/**
 * Ported from the source system's brochure designer (plan AI-24) through scripts/product/neutralize.mjs.
 * What a brochure profile holds: a WRITING plan (the parts of the brochure in order, the voice,
 * how headlines and facts are written) and a DESIGN plan (the orientation, the look, and the pages in order,
 * each a layout from layouts.ts with its settings and what picture it needs). Learned from competitors'
 * brochures by brochure_profile; edited by people in Content settings; read by brochure_make.
 *
 * The product's fixed rules (the writer's facts and house rules, WRITER_RULES) are not part of a profile and
 * cannot be dropped by one, the same as writing profiles.
 */
import { DEFAULT_THEME, isLayoutKey, isPalette, LAYOUTS, type BrochureTheme, type LayoutKey, type PageParams } from './layouts.js';

export interface WritingSection { key: string; name_ar: string; name_en: string; purpose: string; content: string; style: string; words: number; required: boolean }
export interface WritingSpec {
  voice: string;
  headline_rule: string;
  facts_rule: string;
  languages: 'ar' | 'en' | 'ar_en';
  /** Whether the brochure prints prices (2026-11-04, the owner's question made a setting): 'hide' takes every
   *  price out of the facts the writer gets, so the numbers check also drops one the writer adds. */
  prices: 'show' | 'hide';
  sections: WritingSection[];
  /** Real lines from the brochures it was learned from: the way of writing, never to be copied. */
  examples: string[];
  /** The profile's own rules on top of the product's. */
  rules: string[];
}
export interface PagePlan {
  key: string;
  name_ar: string;
  name_en: string;
  layout: LayoutKey;
  /** The writing section this page carries. */
  section: string;
  /** One page per available unit type (unit layout only). */
  repeat?: 'unit_types';
  params: PageParams;
  /** What picture the page wants: subject, light, framing (for the picker). */
  picture_note: string;
  /** false: left out when the facts or the pictures cannot fill it. */
  required: boolean;
}
export interface DesignSpec {
  orientation: 'portrait' | 'landscape';
  theme: BrochureTheme;
  pages: PagePlan[];
  /** How this kind of brochure uses pictures overall (for the picker). */
  picture_rules: string[];
}
export interface BrochureSpec { writing: WritingSpec; design: DesignSpec }

export const MAX_PAGES = 24;
export const MAX_UNIT_PAGES = 6;

const s = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const one = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : d);
const slug = (v: unknown, d: string) => (s(v, 60).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || d);

export function cleanParams(raw: unknown): PageParams {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: PageParams = {};
  if (isPalette(r.tone)) out.tone = r.tone;
  if (r.words_at !== undefined) out.words_at = one(r.words_at, ['top', 'bottom', 'center'] as const, 'bottom');
  if (r.picture !== undefined) out.picture = one(r.picture, ['none', 'start', 'end', 'top', 'bottom', 'background', 'strip'] as const, 'none');
  if (r.picture_share !== undefined) out.picture_share = num(r.picture_share, 0.35, 0.65, 0.5);
  if (r.items_style !== undefined) out.items_style = one(r.items_style, ['grid', 'pills', 'list'] as const, 'grid');
  if (r.align !== undefined) out.align = one(r.align, ['start', 'center'] as const, 'start');
  return out;
}

export function cleanTheme(raw: unknown): BrochureTheme {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    palette: isPalette(r.palette) ? r.palette : DEFAULT_THEME.palette,
    headline_font: one(r.headline_font, ['Amiri', 'Tajawal'] as const, DEFAULT_THEME.headline_font),
    decoration: one(r.decoration, ['none', 'rule', 'triangles'] as const, DEFAULT_THEME.decoration),
    page_numbers: typeof r.page_numbers === 'boolean' ? r.page_numbers : DEFAULT_THEME.page_numbers,
    margins: one(r.margins, ['airy', 'tight'] as const, DEFAULT_THEME.margins),
  };
}

/** A spec from anywhere (the AI, a person's edit, an old version) made safe to draw: unknown layouts dropped, limits kept. */
export function cleanSpec(raw: unknown): BrochureSpec {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const w = (r.writing && typeof r.writing === 'object' ? r.writing : {}) as Record<string, unknown>;
  const d = (r.design && typeof r.design === 'object' ? r.design : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const sections = arr<Record<string, unknown>>(w.sections).slice(0, 20).map((x, i) => {
    let key = slug(x.key, `part_${i + 1}`);
    while (seen.has(key)) key = `${key}_${i + 1}`;
    seen.add(key);
    return { key, name_ar: s(x.name_ar, 80) || key, name_en: s(x.name_en, 80) || key, purpose: s(x.purpose), content: s(x.content), style: s(x.style), words: Math.round(num(x.words, 0, 400, 40)), required: x.required !== false };
  });
  const keys = new Set<string>();
  const pages = arr<Record<string, unknown>>(d.pages).filter((p) => isLayoutKey(p.layout)).slice(0, MAX_PAGES).map((p, i) => {
    let key = slug(p.key, `page_${i + 1}`);
    while (keys.has(key)) key = `${key}_${i + 1}`;
    keys.add(key);
    const layout = p.layout as LayoutKey;
    return {
      key, layout, name_ar: s(p.name_ar, 80) || LAYOUTS[layout].ar, name_en: s(p.name_en, 80) || LAYOUTS[layout].en,
      section: s(p.section, 60), ...(p.repeat === 'unit_types' && layout === 'unit' ? { repeat: 'unit_types' as const } : {}),
      params: cleanParams(p.params), picture_note: s(p.picture_note, 300), required: p.required === true,
    };
  });
  return {
    writing: {
      voice: s(w.voice, 900), headline_rule: s(w.headline_rule, 600), facts_rule: s(w.facts_rule, 600),
      languages: one(w.languages, ['ar', 'en', 'ar_en'] as const, 'ar'),
      prices: one(w.prices, ['show', 'hide'] as const, 'show'),
      sections, examples: arr<unknown>(w.examples).map((x) => s(x, 240)).filter(Boolean).slice(0, 10),
      rules: arr<unknown>(w.rules).map((x) => s(x, 300)).filter(Boolean).slice(0, 12),
    },
    design: {
      orientation: one(d.orientation, ['portrait', 'landscape'] as const, 'portrait'),
      theme: cleanTheme(d.theme),
      pages: pages.length ? pages : DEFAULT_SPEC.design.pages,
      picture_rules: arr<unknown>(d.picture_rules).map((x) => s(x, 300)).filter(Boolean).slice(0, 10),
    },
  };
}

/** The standard brochure when no profile is chosen: the common shape of project brochures, in the company's brand. */
export const DEFAULT_SPEC: BrochureSpec = {
  writing: {
    voice: 'Warm, confident Saudi Arabic in plain modern standard Arabic; short sentences; speaks to a family choosing a home; no exaggeration.',
    headline_rule: 'Short headlines of three to seven words that name a benefit or a feeling; never a slogan with no meaning.',
    facts_rule: 'Numbers as digits with their unit (م²، غرف، دورات مياه); every number from the facts; ranges written as «من … إلى …».',
    languages: 'ar',
    prices: 'show',
    sections: [
      { key: 'cover', name_ar: 'الغلاف', name_en: 'Cover', purpose: 'Introduce the project at a glance.', content: 'project name, district and status', style: 'one short selling line', words: 8, required: true },
      { key: 'story', name_ar: 'قصة المشروع', name_en: 'Project story', purpose: 'Say what the project is and who it is for.', content: 'project type, district, the idea behind the design', style: 'two short paragraphs', words: 70, required: true },
      { key: 'numbers', name_ar: 'المشروع بالأرقام', name_en: 'In numbers', purpose: 'Give the key numbers.', content: 'units available, areas, bedrooms, handover', style: 'big numbers with short labels', words: 25, required: false },
      { key: 'location', name_ar: 'الموقع', name_en: 'Location', purpose: 'Place the project in the city.', content: 'district, city, nearby places from the facts', style: 'a short paragraph and a list', words: 50, required: true },
      { key: 'design', name_ar: 'التصميم', name_en: 'Design', purpose: 'Show the architecture and the life inside.', content: 'facade, interiors, finishes from the facts', style: 'a headline and a short paragraph', words: 45, required: false },
      { key: 'features', name_ar: 'المميزات', name_en: 'Features', purpose: 'List what the project offers.', content: 'the project features from the facts', style: 'short labels with icons', words: 40, required: true },
      { key: 'units', name_ar: 'النماذج', name_en: 'Unit types', purpose: 'Describe each available unit type.', content: 'area, bedrooms, bathrooms, price from, components', style: 'specs and a list', words: 40, required: true },
      { key: 'payment', name_ar: 'خطة الدفع', name_en: 'Payment', purpose: 'Explain how to pay when the facts give a plan.', content: 'down payment, during construction, on handover', style: 'steps with percents', words: 25, required: false },
      { key: 'closing', name_ar: 'الختام', name_en: 'Closing', purpose: 'Invite the reader to visit or call.', content: 'an invitation (the page itself prints the credit and the company\'s contact lines)', style: 'one line', words: 12, required: true },
    ],
    examples: [],
    rules: [],
  },
  design: {
    orientation: 'portrait',
    theme: DEFAULT_THEME,
    pages: [
      { key: 'cover', name_ar: 'الغلاف', name_en: 'Cover', layout: 'cover', section: 'cover', params: { words_at: 'bottom' }, picture_note: 'the best daylight or golden-hour exterior of the whole building', required: true },
      { key: 'story', name_ar: 'قصة المشروع', name_en: 'Project story', layout: 'statement', section: 'story', params: { picture: 'strip' }, picture_note: 'a wide exterior or street view', required: true },
      { key: 'numbers', name_ar: 'بالأرقام', name_en: 'In numbers', layout: 'numbers', section: 'numbers', params: { picture: 'top' }, picture_note: 'a facade detail', required: false },
      { key: 'location', name_ar: 'الموقع', name_en: 'Location', layout: 'location', section: 'location', params: {}, picture_note: 'an aerial view or a map when one exists', required: true },
      { key: 'design', name_ar: 'التصميم', name_en: 'Design', layout: 'split', section: 'design', params: { picture: 'top', picture_share: 0.55 }, picture_note: 'an interior living space', required: false },
      { key: 'gallery', name_ar: 'معرض', name_en: 'Gallery', layout: 'gallery', section: 'design', params: {}, picture_note: 'three or four interiors and exteriors not used elsewhere', required: false },
      { key: 'features', name_ar: 'المميزات', name_en: 'Features', layout: 'features', section: 'features', params: { items_style: 'grid' }, picture_note: '', required: true },
      { key: 'unit', name_ar: 'نموذج', name_en: 'Unit type', layout: 'unit', section: 'units', repeat: 'unit_types', params: {}, picture_note: 'the unit type floor plan', required: true },
      { key: 'payment', name_ar: 'خطة الدفع', name_en: 'Payment', layout: 'payment', section: 'payment', params: {}, picture_note: '', required: false },
      { key: 'closing', name_ar: 'الختام', name_en: 'Back cover', layout: 'closing', section: 'closing', params: {}, picture_note: 'a dusk exterior', required: true },
    ],
    picture_rules: ['Every picture is the project\'s own; never a picture with words or a logo on it; never the same picture twice.'],
  },
};

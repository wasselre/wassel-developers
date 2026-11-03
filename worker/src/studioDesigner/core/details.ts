// GENERATED from src/lib/studioDesigner/core/details.ts by scripts/sync-designer-core.mjs. Edit that file and re-run the script.
/**
 * A design's details as pieces (2026-11-03). Riva and Al Ramz draw each fact
 * on its own: an icon, a value, a two-word label; we wrote them as sentences.
 * These items are built by code from the project's verified facts only, so a
 * piece never says a number the facts do not.
 */
import type { IconKey } from './icons.js';
import type { FactItem, FactKind, FactsElement } from './types.js';

/** The fields of a verified fact these pieces read (the worker's DesignFacts and GroundingFact both fit). */
export interface FactSource {
  key: string;
  value: unknown;
  rendered?: string;
  claimable?: boolean;
}

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

const fmt = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function rangeOf(v: unknown): { min: number; max: number } | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as { min?: unknown; max?: unknown };
  const lo = numOf(r.min) ?? numOf(r.max), hi = numOf(r.max) ?? numOf(r.min);
  return lo !== null && hi !== null && lo > 0 ? { min: Math.min(lo, hi), max: Math.max(lo, hi) } : null;
}

const span = (r: { min: number; max: number }, unit = ''): string => (r.min === r.max ? `${fmt(r.min)}${unit}` : `${fmt(r.min)} – ${fmt(r.max)}${unit}`);

/** Which icon a feature gets, by its words; a plain check mark when none fits. */
const FEATURE_ICONS: [RegExp, IconKey][] = [
  [/مصعد|مصاعد/, 'lift'],
  [/سمارت|ذكي|ذكية/, 'smart_home'],
  [/تكييف|مكيف/, 'ac'],
  [/خادم/, 'maid_room'],
  [/سائق/, 'driver_room'],
  [/مسبح/, 'pool'],
  [/نادي|رياضي|جيم/, 'gym'],
  [/أطفال|اطفال|حضانة|ألعاب|العاب/, 'kids'],
  [/كاميرا|مراقبة|حراسة|أمن|امن/, 'security'],
  [/موقف|مواقف|كراج|جراج/, 'parking'],
  [/حديق|حدائق|خضراء|ممشى|ممشي|لاندسكيب/, 'garden'],
  [/سطح|روف|تراس/, 'roof'],
  [/بلكون|شرفة|شرفات/, 'balcony'],
  [/مدخل|مداخل/, 'entrance'],
  [/مستودع|مخزن|غرفة غسيل/, 'storage'],
  [/واجه/, 'facade'],
  [/مجلس|صالة|معيشة/, 'living'],
  [/مطبخ/, 'kitchen'],
  [/ضمان|ضمانات/, 'warranty'],
  [/دور|أدوار|ادوار/, 'floors'],
  [/مدرس|جامعة/, 'school'],
  [/مستشفى|مستشفي/, 'hospital'],
  [/مول|تسوق|أسواق|اسواق/, 'shopping'],
  [/مترو/, 'metro'],
  [/مسجد|جامع/, 'landmark'],
];

export function iconForFeature(text: string): IconKey {
  return FEATURE_ICONS.find(([re]) => re.test(text))?.[1] ?? 'feature';
}

/** Longer than this, a feature is a sentence, not a piece. */
const FEATURE_MAX = 22;

/** Every detail the facts allow, in a stable order; a layout picks from these. */
export function factItemsFrom(facts: FactSource[]): FactItem[] {
  const by = new Map(facts.filter((f) => f.claimable !== false).map((f) => [f.key, f]));
  const out: FactItem[] = [];

  const area = rangeOf(by.get('area_range')?.value);
  if (area) out.push({ kind: 'area', icon: 'area', value: span(area, ' م²'), label: area.min === area.max ? 'المساحة' : 'المساحات' });

  const beds = rangeOf(by.get('bedrooms')?.value);
  if (beds) out.push({ kind: 'bedrooms', icon: 'bedrooms', value: span(beds), label: beds.max === 1 ? 'غرفة نوم' : 'غرف نوم' });

  // Bathrooms are known per available unit type only.
  const baths = facts.filter((f) => /^unit:[^:]+$/.test(f.key)).flatMap((f) => ((f.value as { baths?: unknown })?.baths ?? []) as unknown[])
    .map(numOf).filter((n): n is number => n !== null && n > 0);
  if (baths.length) out.push({ kind: 'bathrooms', icon: 'bathrooms', value: span({ min: Math.min(...baths), max: Math.max(...baths) }), label: 'دورات مياه' });

  const price = numOf(by.get('price_from')?.value);
  if (price !== null && price > 0) out.push({ kind: 'price', icon: 'price', value: `${fmt(price)} ر.س`, label: 'تبدأ من' });

  const loc = by.get('location')?.value as { district?: string | null; city?: string | null } | undefined;
  const district = loc?.district?.trim() ? (loc.district.trim().startsWith('حي') ? loc.district.trim() : `حي ${loc.district.trim()}`) : null;
  const city = loc?.city?.trim() || null;
  if (district || city) out.push({ kind: 'location', icon: 'location', value: district ?? city!, ...(district && city ? { label: city } : {}) });

  const handover = by.get('handover_date')?.value;
  if (typeof handover === 'string' && /^\d{4}-\d{2}/.test(handover)) {
    const m = Number(handover.slice(5, 7));
    if (m >= 1 && m <= 12) out.push({ kind: 'handover', icon: 'handover', value: `${AR_MONTHS[m - 1]} ${handover.slice(0, 4)}`, label: 'التسليم المتوقع' });
  }

  const units = numOf(by.get('available_units')?.value);
  const total = numOf(by.get('unit_count')?.value);
  if (units !== null && units > 0) out.push({ kind: 'units', icon: 'units', value: fmt(units), label: 'وحدة متاحة' });
  else if (total !== null && total > 0) out.push({ kind: 'units', icon: 'units', value: fmt(total), label: 'وحدة سكنية' });

  const pct = (key: string, label: string) => {
    const v = numOf(by.get(key)?.value);
    if (v !== null && v > 0) out.push({ kind: 'payment', icon: 'percent', value: `${fmt(v)}٪`, label });
  };
  pct('down_payment_percent', 'دفعة أولى');
  pct('during_construction_percent', 'أثناء الإنشاء');
  pct('on_handover_percent', 'عند التسليم');
  const months = numOf(by.get('post_handover_months')?.value);
  if (months !== null && months > 0) out.push({ kind: 'payment', icon: 'payment', value: `${fmt(months)} شهر`, label: 'تقسيط بعد التسليم' });

  // Features: the project's own list, then what every available unit of a type has.
  const seen = new Set<string>();
  const feature = (text: unknown) => {
    if (typeof text !== 'string') return;
    const t = text.replace(/\s+/g, ' ').trim();
    if (!t || t.length > FEATURE_MAX || seen.has(t)) return;
    seen.add(t);
    out.push({ kind: 'feature', icon: iconForFeature(t), value: t });
  };
  for (const f of facts) if (f.key.startsWith('feature:') && f.claimable !== false) feature(f.value);
  for (const f of facts) if (/^unit:[^:]+:in_every_unit$/.test(f.key) && Array.isArray(f.value)) f.value.forEach(feature);

  // Distances and drive times that are numbers in the record.
  for (const f of facts) {
    if (f.claimable === false || numOf(f.value) === null) continue;
    const name = f.key.startsWith('distance:') ? f.key.slice(9) : f.key.startsWith('duration:') ? f.key.slice(9) : null;
    if (!name || name.length > FEATURE_MAX) continue;
    const unit = f.key.startsWith('duration:') ? 'دقيقة' : /\sم\s/.test(f.rendered ?? '') ? 'م' : 'كم';
    out.push({ kind: 'distance', icon: f.key.startsWith('duration:') ? 'time' : 'distance', value: `${fmt(numOf(f.value)!)} ${unit}`, label: name });
  }
  return out;
}

/** The details a layout takes: its kinds in order, at most `max`. */
export function pickFacts(items: FactItem[] | undefined, pick: FactKind[], max: number): FactItem[] {
  const out: FactItem[] = [];
  for (const kind of pick) {
    for (const it of items ?? []) {
      if (out.length >= max) return out;
      if (it.kind === kind && !out.includes(it)) out.push(it);
    }
  }
  return out;
}

const W = 0.52; // average Arabic glyph width per px of font size (Tajawal)

/** First guess of a facts block's height; the renderer measures the real one and re-flow uses that. */
export function estimateFactsHeight(el: Pick<FactsElement, 'style' | 'items' | 'columns' | 'size' | 'labelSize' | 'iconSize' | 'gap' | 'w'>): number {
  const n = el.items.length;
  if (!n) return 0;
  const gap = el.gap ?? el.size * 0.8;
  const hasLabel = el.items.some((i) => i.label);
  const textW = (i: { value: string; label?: string }) => Math.max(i.value.length * el.size * W, (i.label ?? '').length * el.labelSize * W);
  const stacked = (el.iconSize ? el.iconSize + el.size * 0.35 : 0) + el.size * 1.25 + (hasLabel ? el.labelSize * 1.35 : 0);
  const rows = (cellW: (i: FactItem) => number) => {
    let lines = 1, used = 0;
    for (const it of el.items) {
      const w = cellW(it) + gap;
      if (used + w > el.w && used > 0) { lines += 1; used = 0; }
      used += w;
    }
    return lines;
  };
  switch (el.style) {
    case 'grid': {
      const r = Math.ceil(n / Math.max(1, el.columns ?? 3));
      return Math.ceil(r * stacked + (r - 1) * gap) + 2;
    }
    case 'card': {
      const r = Math.ceil(n / Math.max(1, el.columns ?? 3));
      return Math.ceil(r * stacked + (r - 1) * gap + 2 * el.size * 0.9) + 2;
    }
    case 'list': {
      const r = Math.ceil(n / Math.max(1, el.columns ?? 2));
      const row = Math.max(el.iconSize, el.size * 1.3 + (hasLabel ? el.labelSize * 1.3 : 0));
      return Math.ceil(r * row + (r - 1) * gap) + 2;
    }
    case 'pills': {
      const h = el.size * 1.3 + el.size * 0.7;
      const l = rows((i) => i.value.length * el.size * W + (el.iconSize ? el.iconSize + el.size * 0.4 : 0) + el.size * 1.6);
      return Math.ceil(l * h + (l - 1) * gap * 0.6) + 2;
    }
    case 'band': {
      const h = Math.max(el.iconSize, el.size * 1.3) + el.size * 0.9;
      const l = rows((i) => textW(i) + el.iconSize + el.size);
      return Math.ceil(l * h) + 2;
    }
    case 'big': {
      const h = el.size * 1.15 + (hasLabel ? el.labelSize * 1.35 : 0) + (el.iconSize ? el.iconSize + el.size * 0.2 : 0);
      const l = rows(textW);
      return Math.ceil(l * h + (l - 1) * gap) + 2;
    }
    default: {
      const l = rows((i) => Math.max(textW(i), el.iconSize));
      return Math.ceil(l * stacked + (l - 1) * gap) + 2;
    }
  }
}

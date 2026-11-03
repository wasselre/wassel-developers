// GENERATED from src/lib/studioDesigner/core/designProfile.ts by scripts/sync-designer-core.mjs. Edit that file and re-run the script.
/**
 * Design profiles (2026-11-03). The owner: design choices "should not be fixed
 * in the code, it should be something per profile … building the ability to
 * build profiles through the app". A profile's look is a set of settings that
 * a person edits on screen; this file turns them into the style card's layouts
 * and picture rules, so the composer, the renderer and the checks read a
 * profile exactly as they read a hand-made card. Every setting has a default,
 * every value is clamped, and the company's identity stays its own: colours are
 * palette roles its Brand fills, fonts are the product's two, the logo is its own.
 */
import type {
  ColorValue, FactKind, FactsStyle, FontFamily, FracBox, GroupItem, LayoutSlot, LayoutVariant, PerFormat,
  StyleParts, StyleRequirements, TextGroup,
} from './types.js';

export const DESIGN_SETTINGS_VERSION = 1;

export type LogoPlace = 'top-right' | 'top-center' | 'top-left' | 'bottom-left' | 'bottom-right';
export type WordColor = 'light' | 'dark' | 'soft' | 'white' | 'shade';
/** Shading tones: the deep shade, a night blue-grey, the company's dark and its light veil (roles become the company's colours when composed). */
export type ShadeTone = 'shade' | 'night' | 'dark' | 'light';
export const SHADE_TONES: Record<ShadeTone, ColorValue> = { shade: 'shade', night: '#121B28', dark: 'dark', light: 'light' };
export const PICTURE_SUBJECTS = ['exterior', 'facade', 'aerial', 'interior', 'courtyard', 'amenity', 'night'] as const;
export const PICTURE_LIGHTS = ['day', 'golden', 'dusk', 'night'] as const;

export interface DesignSettings {
  v: 1;
  /** The main block of words. `at` is where it starts (top) or ends (bottom), as a share of the height. */
  words: {
    anchor: 'top' | 'bottom'; at: number; at_tall: number; align: 'right' | 'center' | 'left'; width: number;
    color: WordColor; secondary: WordColor; panel: boolean; panel_color: 'shade' | 'dark' | 'light';
  };
  /** project_name: the project's name is the big one-line headline and the writer's line sits under it, smaller. */
  headline: { mode: 'selling_line' | 'project_name'; font: FontFamily; size: number; max_words: number };
  lines: { project: boolean; status: boolean; location: boolean; sub: boolean; benefits: boolean };
  price: { place: 'with_words' | 'bottom' | 'hidden'; size: number };
  /** How details are drawn: 'none' writes them as lines; any other style draws pieces with icons from verified facts. */
  details: { style: 'none' | Exclude<FactsStyle, 'list'>; pick: FactKind[]; max: number; features_slide: boolean };
  decoration: { divider: 'none' | 'rule'; frame: boolean };
  logo: { place: LogoPlace; width: number };
  /** tall_edge: on a 9:16 the logo and call to action sit near the bottom edge (organic posts), not above Meta's buttons. */
  footer: { cta: boolean; domain: boolean; tall_edge: boolean };
  shading: { tone: ShadeTone; top: number; top_reach: number; bottom: number; bottom_reach: number };
  background: ColorValue;
  /** zone: where the building should sit, [highest top, base] as shares of the height; null leaves it as it falls. */
  picture: {
    subjects: string[]; light: string[]; bright: boolean;
    zone_feed: [number, number] | null; zone_tall: [number, number] | null;
    reframe: boolean; reframe_note: string;
  };
  /** What happens when the words land on the building: stop the design for a person or only warn, and whether more sky may fix it. */
  fixes: { words_off_building: 'stop' | 'warn'; more_sky: boolean; min_building: number };
}

export const DEFAULT_DESIGN_SETTINGS: DesignSettings = {
  v: 1,
  words: { anchor: 'top', at: 0.1, at_tall: 0.2, align: 'center', width: 0.84, color: 'light', secondary: 'soft', panel: false, panel_color: 'shade' },
  headline: { mode: 'selling_line', font: 'Amiri', size: 84, max_words: 6 },
  lines: { project: true, status: false, location: true, sub: true, benefits: false },
  price: { place: 'with_words', size: 54 },
  details: { style: 'none', pick: ['area', 'bedrooms', 'location', 'feature'], max: 4, features_slide: false },
  decoration: { divider: 'none', frame: false },
  logo: { place: 'top-center', width: 0.2 },
  footer: { cta: true, domain: true, tall_edge: false },
  shading: { tone: 'shade', top: 0.6, top_reach: 0.55, bottom: 0.85, bottom_reach: 0.35 },
  background: 'shade',
  picture: { subjects: ['exterior', 'facade'], light: ['day', 'golden', 'dusk'], bright: false, zone_feed: null, zone_tall: null, reframe: false, reframe_note: '' },
  fixes: { words_off_building: 'warn', more_sky: true, min_building: 0.6 },
};

const FACT_KIND_SET = new Set<FactKind>(['area', 'bedrooms', 'bathrooms', 'price', 'location', 'handover', 'units', 'payment', 'feature', 'distance']);
const FACT_STYLES = new Set(['none', 'row', 'grid', 'card', 'pills', 'band', 'big']);
const LOGO_PLACES = new Set<LogoPlace>(['top-right', 'top-center', 'top-left', 'bottom-left', 'bottom-right']);
const WORD_COLORS = new Set<WordColor>(['light', 'dark', 'soft', 'white', 'shade']);

const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
/** One of the allowed values, matched without regard to case or spaces (an AI may write "Top" or "top "); else the default. */
const pick = <T extends string>(v: unknown, ok: Set<T> | readonly T[], def: T): T => {
  if (typeof v !== 'string') return def;
  const want = v.trim().toLowerCase();
  for (const o of ok) if (o.toLowerCase() === want) return o;
  return def;
};
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const zone = (v: unknown): [number, number] | null => {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [t, b] = v;
  if (typeof t !== 'number' || typeof b !== 'number' || !(t > 0.05 && b < 0.98 && b - t > 0.12)) return null;
  return [Math.round(t * 100) / 100, Math.round(b * 100) / 100];
};

/** Any stored or AI-drafted settings, made whole and safe: unknown keys dropped, every value clamped to what the builder can draw. */
export function cleanDesignSettings(raw: unknown): DesignSettings {
  const d = DEFAULT_DESIGN_SETTINGS;
  const r = obj(raw);
  const w = obj(r.words), h = obj(r.headline), l = obj(r.lines), p = obj(r.price), de = obj(r.details), dc = obj(r.decoration);
  const lo = obj(r.logo), f = obj(r.footer), sh = obj(r.shading), pic = obj(r.picture), fx = obj(r.fixes);
  const anchor = pick(w.anchor, ['top', 'bottom'] as const, d.words.anchor);
  const mode = pick(h.mode, ['selling_line', 'project_name'] as const, d.headline.mode);
  const font = pick(h.font, ['Amiri', 'Tajawal'] as const, d.headline.font);
  const pickKinds = Array.isArray(de.pick)
    ? [...new Set(de.pick.map((k) => (typeof k === 'string' ? k.trim().toLowerCase() : k)).filter((k): k is FactKind => FACT_KIND_SET.has(k as FactKind)))]
    : d.details.pick;
  return {
    v: 1,
    words: {
      anchor,
      at: anchor === 'top' ? num(w.at, 0.04, 0.45, d.words.at) : num(w.at, 0.55, 0.92, 0.86),
      at_tall: anchor === 'top' ? num(w.at_tall, 0.08, 0.45, d.words.at_tall) : num(w.at_tall, 0.55, 0.85, 0.76),
      align: pick(w.align, ['right', 'center', 'left'] as const, d.words.align),
      width: num(w.width, 0.4, 0.9, d.words.width),
      color: pick(w.color, WORD_COLORS, d.words.color),
      secondary: pick(w.secondary, WORD_COLORS, d.words.secondary),
      panel: bool(w.panel, d.words.panel),
      panel_color: pick(w.panel_color, ['shade', 'dark', 'light'] as const, d.words.panel_color),
    },
    headline: { mode, font, size: Math.round(num(h.size, 48, 130, mode === 'project_name' ? 110 : d.headline.size)), max_words: Math.round(num(h.max_words, 2, 10, d.headline.max_words)) },
    lines: {
      project: bool(l.project, d.lines.project), status: bool(l.status, d.lines.status), location: bool(l.location, d.lines.location),
      sub: bool(l.sub, d.lines.sub), benefits: bool(l.benefits, d.lines.benefits),
    },
    price: { place: pick(p.place, ['with_words', 'bottom', 'hidden'] as const, d.price.place), size: Math.round(num(p.size, 36, 80, d.price.size)) },
    details: {
      style: pick(de.style, FACT_STYLES, d.details.style) as DesignSettings['details']['style'],
      pick: pickKinds.length ? pickKinds : d.details.pick,
      max: Math.round(num(de.max, 1, 8, d.details.max)),
      features_slide: bool(de.features_slide, d.details.features_slide),
    },
    decoration: {
      divider: pick(dc.divider, ['none', 'rule'] as const, d.decoration.divider),
      frame: bool(dc.frame, d.decoration.frame),
    },
    logo: { place: pick(lo.place, LOGO_PLACES, d.logo.place), width: num(lo.width, 0.12, 0.3, d.logo.width) },
    footer: { cta: bool(f.cta, d.footer.cta), domain: bool(f.domain, d.footer.domain), tall_edge: bool(f.tall_edge, d.footer.tall_edge) },
    shading: {
      tone: pick(sh.tone, ['shade', 'night', 'dark', 'light'] as const, d.shading.tone),
      top: num(sh.top, 0, 0.95, d.shading.top), top_reach: num(sh.top_reach, 0.2, 0.9, d.shading.top_reach),
      bottom: num(sh.bottom, 0, 0.98, d.shading.bottom), bottom_reach: num(sh.bottom_reach, 0.15, 0.8, d.shading.bottom_reach),
    },
    background: pick(r.background as WordColor, WORD_COLORS, 'shade'),
    picture: {
      subjects: Array.isArray(pic.subjects) ? [...new Set(pic.subjects.map((x) => pick<string>(x, PICTURE_SUBJECTS, '')).filter(Boolean))] : d.picture.subjects,
      light: Array.isArray(pic.light) ? [...new Set(pic.light.map((x) => pick<string>(x, PICTURE_LIGHTS, '')).filter(Boolean))] : d.picture.light,
      bright: bool(pic.bright, d.picture.bright),
      zone_feed: zone(pic.zone_feed), zone_tall: zone(pic.zone_tall),
      reframe: bool(pic.reframe, d.picture.reframe),
      reframe_note: typeof pic.reframe_note === 'string' ? pic.reframe_note.slice(0, 400) : '',
    },
    fixes: {
      words_off_building: pick(fx.words_off_building, ['stop', 'warn'] as const, d.fixes.words_off_building),
      more_sky: bool(fx.more_sky, d.fixes.more_sky),
      min_building: num(fx.min_building, 0.5, 0.95, d.fixes.min_building),
    },
  };
}

const pf = <T>(def: T, over: Partial<Record<'9x16' | '4x5' | '16x19', T>> = {}): PerFormat<T> => ({ default: def, ...over });
const FULL: FracBox = [0, 0, 1, 1];
const LIGHT_WORDS = new Set<WordColor>(['light', 'soft', 'white']);

/** Sizes per detail style (px on a 1080-wide canvas), tried on 44 golden-sky pictures on 3 November. */
const DETAIL_PROPS: Record<Exclude<DesignSettings['details']['style'], 'none'>, Record<string, unknown>> = {
  row: { size: 29, weight: 700, labelSize: 23, iconSize: 50, gap: 38 },
  grid: { size: 28, weight: 700, labelSize: 22, iconSize: 44, gap: 30 },
  card: { size: 27, weight: 700, labelSize: 21, iconSize: 40, fillOpacity: 0.8, radius: 26, gap: 26 },
  band: { size: 32, weight: 700, labelSize: 25, iconSize: 38, fillOpacity: 1, radius: 12, gap: 40, dividers: true },
  big: { size: 64, weight: 700, labelSize: 24, iconSize: 0, gap: 56, dividers: true },
  pills: { size: 30, weight: 700, labelSize: 23, iconSize: 36, fillOpacity: 0.86, gap: 24 },
};

function logoBox(place: LogoPlace, width: number, tallEdge: boolean): PerFormat<FracBox> {
  const w = Math.round(width * 1000) / 1000, wt = Math.round(Math.min(0.3, width * 1.15) * 1000) / 1000;
  const x = (side: 'left' | 'right' | 'center', ww: number) => (side === 'left' ? 0.07 : side === 'right' ? Math.round((0.93 - ww) * 1000) / 1000 : Math.round(((1 - ww) / 2) * 1000) / 1000);
  const side = place.endsWith('left') ? 'left' : place.endsWith('right') ? 'right' : 'center';
  if (place.startsWith('top')) return pf<FracBox>([x(side, w), 0.045, w, 0], { '9x16': [x(side, wt), tallEdge ? 0.04 : 0.132, wt, 0], '16x19': [x(side, w), 0.042, w, 0] });
  return pf<FracBox>([x(side, w), 0.9, w, 0], { '9x16': [x(side, wt), tallEdge ? 0.917 : 0.765, wt, 0], '16x19': [x(side, w), 0.9, w, 0] });
}

/** The fixed slots: picture, shading, frame, pattern band, logo, call to action and domain. */
function fixedSlots(s: DesignSettings): LayoutSlot[] {
  const tone = SHADE_TONES[s.shading.tone];
  const focusY = s.picture.zone_feed ? Math.round(Math.min(80, Math.max(40, ((s.picture.zone_feed[0] + s.picture.zone_feed[1]) / 2) * 100))) : 55;
  const out: LayoutSlot[] = [{ id: 'photo', kind: 'image', imageIndex: 0, box: pf(FULL), props: { fit: 'cover', focusX: 50, focusY, zoom: 1 } }];
  const r = (v: number) => Math.round(v * 1000) / 1000;
  if (s.shading.top > 0) {
    const reach = Math.round(s.shading.top_reach * 100);
    out.push({ id: 'shade-top', kind: 'shade', box: pf(FULL), props: { angle: 180, strength: 1, stops: [
      { color: tone, alpha: r(s.shading.top), at: 0 }, { color: tone, alpha: r(s.shading.top * 0.65), at: Math.round(reach * 0.55) }, { color: tone, alpha: 0, at: reach }] } });
  }
  if (s.shading.bottom > 0) {
    const reach = Math.round(s.shading.bottom_reach * 100);
    out.push({ id: 'shade-bottom', kind: 'shade', box: pf(FULL, { '9x16': s.footer.tall_edge ? FULL : [0, 0.5, 1, 0.5] }), props: { angle: 0, strength: 1, stops: [
      { color: tone, alpha: r(s.shading.bottom), at: 0 }, { color: tone, alpha: r(s.shading.bottom * 0.6), at: Math.round(reach * 0.45) }, { color: tone, alpha: 0, at: reach }] } });
    // A 9:16 above Meta's buttons: the footer sits at 77-80%, so the dark band reaches up to it and covers the rest.
    if (!s.footer.tall_edge) {
      out.push({ id: 'shade-foot', kind: 'shade', box: pf<FracBox>([0, 1, 1, 0], { '9x16': [0, 0.66, 1, 0.34] }), props: { angle: 180, strength: 1, stops: [
        { color: tone, alpha: 0, at: 0 }, { color: tone, alpha: r(Math.min(0.95, s.shading.bottom * 0.75)), at: 30 }, { color: tone, alpha: r(Math.min(0.96, s.shading.bottom)), at: 100 }] } });
    }
  }
  const light = LIGHT_WORDS.has(s.words.color);
  if (s.decoration.frame) {
    out.push({ id: 'frame', kind: 'shape', box: pf<FracBox>([0.044, 0.024, 0.912, 0.952], { '9x16': [0.044, 0.02, 0.912, 0.96], '16x19': [0.04, 0.03, 0.92, 0.94] }),
      props: { shape: 'frame', stroke: light ? 'light' : 'dark', strokeWidth: 2, strokeOpacity: 0.55 } });
  }
  out.push({ id: 'logo', kind: 'logo', box: logoBox(s.logo.place, s.logo.width, s.footer.tall_edge), props: { variant: 'logo' } });
  // The call to action and domain take the bottom corner the logo leaves free.
  const logoBottom = s.logo.place.startsWith('bottom');
  const ctaRight = logoBottom && !s.logo.place.endsWith('right');
  const yCta = 0.875, yDom = 0.93, tCta = s.footer.tall_edge ? 0.905 : 0.766, tDom = s.footer.tall_edge ? 0.94 : 0.803;
  const ctaX = ctaRight ? 0.55 : 0.07;
  if (s.footer.cta) {
    out.push({ id: 'cta', kind: 'text', role: 'cta', box: pf<FracBox>([ctaX, yCta, 0.38, 0.038], { '9x16': [ctaX, tCta, 0.38, 0.029], '16x19': [ctaX, yCta, 0.38, 0.036] }),
      props: { font: 'Tajawal', weight: 700, size: 30, lineHeight: 1.4, color: s.words.color, align: ctaRight ? 'right' : 'left', valign: 'bottom' } });
  }
  if (s.footer.domain) {
    const domX = ctaRight ? 0.55 : logoBottom ? 0.07 : 0.55;
    out.push({ id: 'domain', kind: 'text', role: 'domain', box: pf<FracBox>([domX, yDom, 0.38, 0.026], { '9x16': [domX, tDom, 0.38, 0.018], '16x19': [domX, yDom + 0.004, 0.38, 0.024] }),
      props: { font: 'Tajawal', weight: 500, size: 23, lineHeight: 1.3, color: s.words.color, align: domX > 0.5 ? 'right' : 'left', dir: 'ltr', letterSpacing: 2 }, optional: true });
  }
  return out;
}

function detailItem(s: DesignSettings, id = 'details'): GroupItem | null {
  if (s.details.style === 'none') return null;
  const light = LIGHT_WORDS.has(s.words.color);
  const base = DETAIL_PROPS[s.details.style];
  const filled = s.details.style === 'card' || s.details.style === 'pills';
  return {
    kind: 'facts', id, style: s.details.style, pick: s.details.pick, max: s.details.max, min: s.details.style === 'big' || s.details.style === 'band' ? 1 : 2,
    ...(s.details.style === 'card' ? { columns: Math.min(4, s.details.max) } : {}),
    props: {
      ...base, color: s.details.style === 'band' ? (light ? 'shade' : 'light') : s.words.color, labelColor: s.details.style === 'band' ? (light ? 'shade' : 'soft') : s.words.color,
      iconColor: 'accent',
      ...(filled ? { fill: light ? 'shade' : 'light' } : {}),
      ...(s.details.style === 'band' ? { fill: light ? 'light' : 'dark' } : {}),
    },
    gapAfter: 0,
  };
}

/** The main block of words, in reading order. */
function wordItems(s: DesignSettings): GroupItem[] {
  const c = s.words.color, c2 = s.words.secondary, hf = s.headline.font;
  const hw = hf === 'Amiri' ? 400 : 700;
  const items: GroupItem[] = [];
  if (s.lines.status) items.push({ kind: 'text', role: 'status', props: { font: 'Tajawal', weight: 500, size: 25, lineHeight: 1.4, color: c2 }, gapAfter: 12, optional: true });
  if (s.headline.mode === 'project_name') {
    items.push({ kind: 'text', role: 'project', props: { font: hf, weight: hw, size: s.headline.size, lineHeight: 1.15, color: c }, gapAfter: 10 });
    if (s.lines.location) items.push({ kind: 'text', role: 'location', props: { font: 'Tajawal', weight: 500, size: 27, lineHeight: 1.4, color: c2 }, gapAfter: 14, optional: true });
    const line = Math.max(30, Math.round(s.headline.size * 0.36));
    items.push({ kind: 'text', role: 'headline', props: { font: 'Tajawal', weight: 700, size: line, lineHeight: 1.4, color: c, balance: true, minSize: Math.max(24, line - 8) }, gapAfter: 18 });
  } else {
    if (s.lines.project) items.push({ kind: 'text', role: 'project', props: { font: 'Tajawal', weight: 700, size: 40, lineHeight: 1.3, color: c }, gapAfter: 6 });
    if (s.lines.location) items.push({ kind: 'text', role: 'location', props: { font: 'Tajawal', weight: 500, size: 27, lineHeight: 1.4, color: c2 }, gapAfter: 16, optional: true });
    items.push({ kind: 'text', role: 'headline', props: { font: hf, weight: hw, size: s.headline.size, lineHeight: 1.2, color: c, balance: true, minSize: Math.max(44, Math.round(s.headline.size * 0.72)) }, gapAfter: 20 });
  }
  if (s.decoration.divider === 'rule') items.push({ kind: 'rule', id: 'rule-mid', w: 76, h: 4, color: 'accent', gapAfter: 20 });
  if (s.lines.sub) items.push({ kind: 'text', role: 'sub', props: { font: 'Tajawal', weight: 500, size: 30, lineHeight: 1.5, color: c }, gapAfter: 18, optional: true });
  if (s.price.place === 'with_words') {
    items.push({ kind: 'text', role: 'price_label', props: { font: 'Tajawal', weight: 500, size: 25, lineHeight: 1.4, color: c }, gapAfter: 2, optional: true });
    items.push({ kind: 'text', role: 'price', props: { font: 'Tajawal', weight: 700, size: s.price.size, lineHeight: 1.1, color: c, isolateNumbers: true, currencySize: Math.round(s.price.size * 0.42) }, gapAfter: 22, optional: true });
  }
  const facts = detailItem(s);
  if (facts) items.push(facts);
  const last = items[items.length - 1];
  if (last) last.gapAfter = 0;
  return items;
}

function insetFor(s: DesignSettings): [number, number] {
  const w = s.words.width, m = 0.07;
  if (s.words.align === 'center') return [Math.round(((1 - w) / 2) * 1000) / 1000, Math.round(((1 - w) / 2) * 1000) / 1000];
  return s.words.align === 'right' ? [Math.round((1 - m - w) * 1000) / 1000, m] : [m, Math.round((1 - m - w) * 1000) / 1000];
}

/** The post layout a profile draws. */
export function buildDesignLayout(s: DesignSettings, key = 'profile', names = { ar: 'تخطيط الملف', en: 'Profile layout' }): LayoutVariant {
  const groups: TextGroup[] = [{
    id: 'copy', anchor: s.words.anchor, at: pf(s.words.at, { '9x16': s.words.at_tall, '16x19': s.words.at }),
    inset: pf(insetFor(s)), align: s.words.align, items: wordItems(s),
    scale: pf(1, { '9x16': 1.12 }), gapScale: pf(1, { '9x16': 1.6 }),
  }];
  const offer: GroupItem[] = [];
  if (s.price.place === 'bottom') {
    offer.push({ kind: 'text', role: 'price_label', props: { font: 'Tajawal', weight: 500, size: 25, lineHeight: 1.4, color: s.words.secondary }, gapAfter: 4, optional: true });
    offer.push({ kind: 'text', role: 'price', props: { font: 'Tajawal', weight: 700, size: s.price.size, lineHeight: 1.1, color: s.words.color, isolateNumbers: true, currencySize: Math.round(s.price.size * 0.42) }, gapAfter: 14, optional: true });
  }
  if (s.lines.benefits) offer.push({ kind: 'text', role: 'benefits', props: { font: 'Tajawal', weight: 500, size: 27, lineHeight: 1.5, color: s.words.secondary }, gapAfter: 0, optional: true });
  if (offer.length) {
    const end = offer[offer.length - 1];
    if (end) end.gapAfter = 0;
    // Above the call to action: 84% of a feed design, 74% of a 9:16 above Meta's buttons.
    groups.push({ id: 'offer', anchor: 'bottom', at: pf(0.845, { '9x16': s.footer.tall_edge ? 0.88 : 0.745, '16x19': 0.845 }), inset: pf(insetFor(s)), align: s.words.align, items: offer, scale: pf(1, { '9x16': 1.08 }) });
  }
  const needs: LayoutVariant['needs'] = ['project', 'headline'];
  if (s.footer.cta) needs.push('cta');
  return {
    key, name_ar: names.ar, name_en: names.en, images: 1, needs, limits: { headline_words: s.headline.max_words },
    background: s.background, fixed: fixedSlots(s), groups,
    panelGroup: 'copy', panelColor: s.words.panel_color, panelOpacity: 0.5, ...(s.words.panel ? { panelAlways: true } : {}),
  };
}

/** A carousel's closing slide: every feature with its icon on a plain page (2026-11-03). */
export function buildFeaturesSlide(s: DesignSettings): LayoutVariant {
  const ink: ColorValue = 'dark';
  return {
    key: 'features-slide', use: 'features_slide', name_ar: 'شريحة المميزات', name_en: 'Features slide', images: 0, needs: ['project'],
    background: 'light',
    fixed: [
      { id: 'band', kind: 'shape', box: pf<FracBox>([0, 0, 1, 0.012]), props: { shape: 'rect', fill: 'accent', fillOpacity: 0.9 } },
      { id: 'logo', kind: 'logo', box: pf<FracBox>([0.07, 0.885, 0.24, 0], { '9x16': [0.065, 0.92, 0.22, 0] }), props: { variant: 'logo' } },
      { id: 'domain', kind: 'text', role: 'domain', box: pf<FracBox>([0.45, 0.905, 0.48, 0.03], { '9x16': [0.45, 0.935, 0.485, 0.02] }),
        props: { font: 'Tajawal', weight: 500, size: 23, lineHeight: 1.3, color: ink, align: 'right', dir: 'ltr', letterSpacing: 2 }, optional: true },
    ],
    groups: [{
      id: 'copy', anchor: 'top', at: pf(0.15, { '9x16': 0.2 }), inset: pf<[number, number]>([0.1, 0.1]), align: 'center',
      scale: pf(1, { '9x16': 1.1 }), gapScale: pf(1, { '9x16': 1.3 }),
      items: [
        { kind: 'text', role: 'project', props: { font: 'Tajawal', weight: 700, size: 32, lineHeight: 1.3, color: 'accent' }, gapAfter: 8 },
        { kind: 'text', role: 'free', props: { text: 'المميزات', font: s.headline.font, weight: s.headline.font === 'Amiri' ? 400 : 700, size: 96, lineHeight: 1.2, color: ink }, gapAfter: 18 },
        { kind: 'rule', id: 'rule', w: 120, h: 3, color: 'accent', gapAfter: 80 },
        { kind: 'facts', id: 'details', style: 'list', columns: 2, pick: ['area', 'bedrooms', 'bathrooms', 'feature', 'handover', 'location'], max: 10, min: 4, gapAfter: 0,
          props: { size: 38, weight: 700, color: ink, labelSize: 27, labelColor: ink, iconSize: 68, iconColor: 'accent', gap: 62 } },
      ],
    }],
  };
}

/** The picture rules the pipeline reads from `parts.imagery.settings` (plates, the building's place, the fixes). */
export function imagerySettingsFor(s: DesignSettings): Record<string, unknown> {
  const zones: Record<string, [number, number]> = {};
  if (s.picture.zone_feed) zones['4x5'] = s.picture.zone_feed;
  if (s.picture.zone_tall) zones['9x16'] = s.picture.zone_tall;
  const top = s.picture.zone_feed?.[0] ?? null;
  return {
    subjects: s.picture.subjects, light: s.picture.light, ...(s.picture.bright ? { bright_required: true } : {}),
    headroom_top: s.words.anchor === 'top' ? Math.round(Math.max(0.2, Math.min(0.6, top ?? s.words.at + 0.3)) * 100) / 100 : 0.15,
    ...(Object.keys(zones).length ? { building_zone: zones } : {}),
    ...(s.picture.reframe ? {
      plate_prompt: `Place the building in the lower part with open sky above it for typography. If the building runs off an edge of the input, it runs off the edge of the new picture too; never invent the missing part. Keep the light and sky colours of the input.${s.picture.reframe_note ? ` ${s.picture.reframe_note}` : ''}`,
    } : {}),
    words_off_building: s.fixes.words_off_building, more_sky: s.fixes.more_sky, min_building: s.fixes.min_building,
  };
}

/** What a profile's settings make of a card: its layouts, picture rules and requirements; the written directions are kept. */
export function compileDesignProfile(s: DesignSettings, parts: StyleParts, names = { ar: 'تخطيط الملف', en: 'Profile layout' }): {
  parts: StyleParts; layouts: LayoutVariant[]; requirements: StyleRequirements;
} {
  const layouts = [buildDesignLayout(s, 'profile', names)];
  if (s.details.features_slide) layouts.push(buildFeaturesSlide(s));
  const next: StyleParts = {
    ...parts,
    imagery: { ...parts.imagery, settings: { ...(parts.imagery?.settings ?? {}), ...imagerySettingsFor(s) } },
    typography: { ...parts.typography, settings: { ...(parts.typography?.settings ?? {}), headline_font: s.headline.font, headline_px: [Math.round(s.headline.size * 0.72), s.headline.size], numerals: 'western', max_headline_words: s.headline.max_words } },
    composition: { ...parts.composition, settings: { ...(parts.composition?.settings ?? {}), alignment: s.words.align } },
    branding: { ...parts.branding, settings: { ...(parts.branding?.settings ?? {}), logo_position: s.logo.place } },
  };
  return { parts: next, layouts, requirements: { minImages: 1, imageKinds: s.picture.subjects.length ? s.picture.subjects : ['exterior'], ...(s.picture.bright ? { brightImagery: true } : {}) } };
}

/** The written directions a new profile starts with until the AI or a person writes better ones. */
export function blankStyleParts(): StyleParts {
  const p = (ar: string, en: string) => ({ direction_ar: ar, direction_en: en, settings: {} });
  return {
    mood: p('', ''), color: p('', ''), imagery: p('', ''), typography: p('', ''), voice: p('', ''),
    composition: p('', ''), graphics: p('', ''), branding: p('', ''),
  };
}

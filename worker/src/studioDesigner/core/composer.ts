// GENERATED from src/lib/studioDesigner/core/composer.ts by scripts/sync-designer-core.mjs. Edit that file and re-run the script.
/**
 * Style card + concept → composition. The AI never places pixels: it picks a
 * card, a layout, the words, the pictures and (for experiments) a treatment;
 * this code turns those choices into an exact, brand-locked composition per
 * format. `reflow` then re-stacks text groups from measured heights.
 */
import { estimateFactsHeight, pickFacts } from './details.js';
import { BRAND_COLORS, FORMATS, isBrandColor, LOGO_ASPECT, type Palette } from './formats.js';
import type {
  ColorValue, Composition, CompositionElement, CompositionMeta, ConceptImage, CreativeCopy, FactsElement, FormatKey,
  GroupItem, ImageElement, LayoutSlot, LayoutVariant, LogoVariant, PerFormat, StyleCardDefinition,
  TextElement, TextGroup, TextRole, Treatment,
} from './types.js';

/** Words a person reads: a text block or a group of details (rules and panels are not). */
const isContent = (el: CompositionElement): boolean => el.kind === 'text' || el.kind === 'facts';

export interface ComposeInput {
  copy: CreativeCopy;
  images: ConceptImage[];
  treatment?: Treatment;
  /** Stamped on the composition: an organic post is not held to Meta's button areas. */
  purpose?: 'paid' | 'organic';
  /** The company's colour for every role (paletteFromBrand). Every role in the result is written as its hex. */
  palette?: Palette;
  /** Width over height of the company's logo file. */
  logoAspect?: number;
}

export interface ComposeResult {
  composition: Composition;
  meta: CompositionMeta;
}

const pick = <T>(v: PerFormat<T>, f: FormatKey): T => (v[f] !== undefined ? (v[f] as T) : v.default);

/** The copy that fills a text role; empty string when the concept has none. */
export function textForRole(copy: CreativeCopy, role: TextRole): string {
  switch (role) {
    case 'project': return copy.project ?? '';
    case 'status': return copy.status ?? '';
    case 'location': return copy.location ?? '';
    case 'kicker': return copy.kicker ?? '';
    case 'headline': return copy.headline ?? '';
    case 'sub': return copy.sub ?? '';
    case 'benefits': return (copy.benefits ?? []).filter(Boolean).join(copy.benefitsAsLines ? '\n' : ' · ');
    case 'price_label': return copy.price ? (copy.priceLabel ?? '') : '';
    case 'price': return copy.price ?? '';
    case 'cta': return copy.cta ?? '';
    case 'domain': return copy.domain ?? '';
    default: return '';
  }
}

/** Every text role a layout can draw (its fixed slots and its stacked groups). */
export function layoutRoles(layout: LayoutVariant): TextRole[] {
  const roles = new Set<TextRole>();
  for (const s of layout.fixed) if (s.kind === 'text' && s.role) roles.add(s.role);
  for (const g of layout.groups) for (const it of g.items) if (it.kind === 'text') roles.add(it.role);
  return [...roles];
}

/** The layouts a post may be drawn on: a card's features slide only ever closes a carousel. */
export function postLayouts(card: Pick<StyleCardDefinition, 'layouts'>): LayoutVariant[] {
  return card.layouts.filter((l) => l.use !== 'features_slide');
}

export function featuresSlideLayout(card: Pick<StyleCardDefinition, 'layouts'>): LayoutVariant | undefined {
  return card.layouts.find((l) => l.use === 'features_slide');
}

/** How a layout draws the details as pieces (icons, values, labels), or null when it writes them as lines. */
export function layoutDetails(layout: LayoutVariant): FactsElement['style'] | null {
  for (const g of layout.groups) for (const it of g.items) if (it.kind === 'facts') return it.style;
  return null;
}

/**
 * Can this layout draw every line of these words? (2026-10-29: a writing
 * profile's sub line and detail lines carry its prices and areas; a layout
 * without those slots would drop them silently.) A layout that draws the
 * details as pieces from the verified facts stands in for the detail lines.
 */
export function layoutDrawsLines(layout: LayoutVariant, words: { sub?: string | null; benefits?: string[] | null }): boolean {
  const roles = layoutRoles(layout);
  const benefits = (words.benefits ?? []).filter((b) => b.trim());
  if (words.sub?.trim() && !roles.includes('sub')) return false;
  if (!roles.includes('benefits') && layoutDetails(layout)) return true;
  if (benefits.length && !roles.includes('benefits')) return false;
  const most = layout.limits?.benefit_lines;
  return most === undefined || benefits.length <= most;
}

/** How much a post can say on a design; null = no limit but the render checks. */
export interface DesignRoom { sub: boolean; benefits: boolean; benefit_lines: number | null; headline_words: number | null }

/**
 * The room of the roomiest layout among these (2026-11-01): a post is drawn on
 * ONE layout, so a sub line in one and detail lines in another do not add up.
 * Detail lines count first, because a profile's prices and areas live there.
 */
export function designRoom(layouts: LayoutVariant[]): DesignRoom {
  const roomOf = (l: LayoutVariant): DesignRoom => {
    const roles = layoutRoles(l);
    return { sub: roles.includes('sub'), benefits: roles.includes('benefits'), benefit_lines: l.limits?.benefit_lines ?? null, headline_words: l.limits?.headline_words ?? null };
  };
  const score = (r: DesignRoom) => (r.benefits ? 2 : 0) + (r.sub ? 1 : 0);
  const larger = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.max(a, b));
  return layouts.map(roomOf).reduce<DesignRoom>((a, b) => {
    if (score(a) !== score(b)) return score(a) > score(b) ? a : b;
    return { ...a, benefit_lines: larger(a.benefit_lines, b.benefit_lines), headline_words: larger(a.headline_words, b.headline_words) };
  }, { sub: false, benefits: false, benefit_lines: 0, headline_words: 0 });
}

const CHAR_FACTOR: Record<'Tajawal' | 'Amiri', number> = { Tajawal: 0.5, Amiri: 0.44 };

/** Rough first guess of a text block's height; `reflow` replaces it with the measured one. */
export function estimateTextHeight(text: string, size: number, lineHeight: number, width: number, font: 'Tajawal' | 'Amiri'): number {
  const factor = CHAR_FACTOR[font];
  let lines = 0;
  for (const line of (text || ' ').split('\n')) {
    const w = Math.max(1, line.length) * size * factor;
    lines += Math.max(1, Math.ceil(w / Math.max(1, width)));
  }
  return Math.ceil(lines * size * lineHeight) + 2;
}

function scaledTextProps(props: Record<string, unknown>, s: number): Partial<TextElement> {
  const out: Partial<TextElement> = {
    font: (props.font as TextElement['font']) ?? 'Tajawal',
    weight: (props.weight as TextElement['weight']) ?? 500,
    size: ((props.size as number) ?? 28) * s,
    lineHeight: (props.lineHeight as number) ?? 1.3,
    color: (props.color as ColorValue) ?? 'light',
    align: (props.align as TextElement['align']) ?? 'right',
    valign: (props.valign as TextElement['valign']) ?? 'top',
    dir: (props.dir as TextElement['dir']) ?? 'rtl',
  };
  if (props.isolateNumbers) out.isolateNumbers = true;
  if (props.balance) out.balance = true;
  if (props.minSize) out.minSize = (props.minSize as number) * s;
  if (props.letterSpacing) out.letterSpacing = (props.letterSpacing as number) * s;
  if (props.underline) {
    const u = props.underline as { color: ColorValue; width: number; offset: number };
    out.underline = { color: u.color, width: u.width * s, offset: u.offset * s };
  }
  return out;
}

function applyTreatment(el: TextElement, t: Treatment | undefined, s: number): TextElement {
  if (el.role !== 'headline' || !t?.headlineFont) return el;
  if (t.headlineFont === 'tajawal-bold') {
    const base = el.font === 'Amiri' ? el.size * 0.8 : el.size;
    return { ...el, font: 'Tajawal', weight: 700, size: base, lineHeight: 1.22, minSize: Math.min(el.minSize ?? 52 * s, base) };
  }
  if (el.font !== 'Amiri') {
    return { ...el, font: 'Amiri', weight: 400, size: el.size / 0.8, lineHeight: 1.2 };
  }
  return el;
}

function fixedElement(slot: LayoutSlot, f: FormatKey, W: number, H: number, s: number, input: ComposeInput): CompositionElement | null {
  const [fx, fy, fw, fh] = pick(slot.box, f);
  const x = fx * W, y = fy * H, w = fw * W, h = fh * H;
  const props = slot.props ?? {};
  switch (slot.kind) {
    case 'image': {
      const img = input.images[slot.imageIndex ?? 0];
      if (!img) return null;
      const plate = img.plates?.[f];
      const el: ImageElement = {
        id: slot.id, kind: 'image', x, y, w, h,
        src: plate ? { fileId: plate, provenance: 'ai_edit' } : { fileId: img.fileId, provenance: img.provenance ?? 'unknown' },
        fit: (props.fit as ImageElement['fit']) ?? 'cover',
        focusX: img.focusX ?? (props.focusX as number) ?? 50,
        focusY: img.focusY ?? (props.focusY as number) ?? 50,
        zoom: img.zoom ?? (props.zoom as number) ?? 1,
      };
      return el;
    }
    case 'shade':
      return {
        id: slot.id, kind: 'shade', x, y, w, h,
        angle: (props.angle as number) ?? 180,
        strength: (props.strength as number) ?? 1,
        stops: (props.stops as { color: ColorValue; alpha: number; at: number }[]) ?? [],
      };
    case 'logo': {
      const variant = (props.variant as LogoVariant) ?? 'logo';
      const aspect = input.logoAspect && input.logoAspect > 0 ? input.logoAspect : LOGO_ASPECT[variant];
      return { id: slot.id, kind: 'logo', variant, aspect, x, y, w, h: w / aspect };
    }
    case 'shape':
      return {
        id: slot.id, kind: 'shape', x, y, w, h,
        shape: (props.shape as 'rect' | 'line' | 'frame') ?? 'rect',
        fill: props.fill as ColorValue | undefined,
        fillOpacity: props.fillOpacity as number | undefined,
        stroke: props.stroke as ColorValue | undefined,
        strokeWidth: props.strokeWidth !== undefined ? (props.strokeWidth as number) * s : undefined,
        strokeOpacity: props.strokeOpacity as number | undefined,
        radius: props.radius as number | undefined,
      };
    case 'text': {
      const role = slot.role ?? 'free';
      // A 'free' slot draws the layout's own fixed words (e.g. a features slide's title), never the model's.
      const text = role === 'free' ? String(props.text ?? '') : textForRole(input.copy, role);
      if (!text && slot.optional) return null;
      if (!text) return null;
      const el = { id: slot.id, kind: 'text', role, text, x, y, w, h, ...scaledTextProps(props, s) } as TextElement;
      return applyTreatment(el, input.treatment, s);
    }
    default:
      return null;
  }
}

interface StackedGroup {
  elements: CompositionElement[];
  meta: CompositionMeta['groups'][number];
}

function stackGroup(group: TextGroup, f: FormatKey, W: number, H: number, s: number, input: ComposeInput): StackedGroup {
  const [li, ri] = pick(group.inset, f);
  const left = li * W;
  const width = W - li * W - ri * W;
  const items: { el: CompositionElement; gapAfter: number }[] = [];
  // A group may size its words and air per format (the tall 9:16 has room to spare).
  const ts = s * (group.scale ? pick(group.scale, f) : 1);
  const gs = s * (group.gapScale ? pick(group.gapScale, f) : 1);
  for (const item of group.items) {
    const built = buildItem(item, group, left, width, ts, input);
    if (built) items.push({ el: built, gapAfter: item.gapAfter * gs });
  }
  // Drop a trailing rule that would hang under nothing.
  while (items.length && !isContent(items[items.length - 1]!.el)) items.pop();
  while (items.length && !isContent(items[0]!.el) && group.anchor === 'top') items.shift();

  const anchorY = pick(group.at, f) * H;
  if (group.anchor === 'top') {
    let y = anchorY;
    for (const it of items) {
      it.el.y = y;
      y += it.el.h + it.gapAfter;
    }
  } else {
    let y = anchorY;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i]!;
      if (i < items.length - 1) y -= it.gapAfter;
      it.el.y = y - it.el.h;
      y = it.el.y;
    }
  }
  return {
    elements: items.map((i) => i.el),
    meta: { id: group.id, anchor: group.anchor, y: anchorY, members: items.map((i) => ({ id: i.el.id, gapAfter: i.gapAfter })) },
  };
}

function placeX(align: TextGroup['align'], left: number, width: number, w: number): number {
  if (align === 'center') return left + (width - w) / 2;
  if (align === 'left') return left;
  return left + width - w;
}

function buildItem(item: GroupItem, group: TextGroup, left: number, width: number, s: number, input: ComposeInput): CompositionElement | null {
  if (item.kind === 'rule') {
    const w = item.w > 0 ? item.w * s : width;
    return {
      id: item.id, kind: 'shape', shape: 'line', x: placeX(group.align, left, width, w), y: 0, w, h: Math.max(1, item.h * s),
      stroke: item.color, strokeOpacity: item.opacity ?? 1, fill: item.color, fillOpacity: item.opacity ?? 1,
    };
  }
  if (item.kind === 'facts') {
    const items = pickFacts(input.copy.facts, item.pick, item.max);
    if (items.length < (item.min ?? 2)) return null;
    const p = item.props;
    const px = (k: string, d: number) => ((p[k] as number | undefined) ?? d) * s;
    const el: FactsElement = {
      id: item.id, kind: 'facts', style: item.style, items, x: left, y: 0, w: width, h: 0,
      ...(item.columns ? { columns: item.columns } : {}),
      font: (p.font as FactsElement['font']) ?? 'Tajawal',
      weight: (p.weight as FactsElement['weight']) ?? 500,
      size: px('size', 30), labelSize: px('labelSize', 22), iconSize: px('iconSize', 44),
      color: (p.color as ColorValue) ?? 'light',
      ...(p.labelColor ? { labelColor: p.labelColor as ColorValue } : {}),
      ...(p.iconColor ? { iconColor: p.iconColor as ColorValue } : {}),
      ...(p.fill ? { fill: p.fill as ColorValue, fillOpacity: (p.fillOpacity as number | undefined) ?? 1 } : {}),
      ...(p.stroke ? { stroke: p.stroke as ColorValue } : {}),
      ...(p.radius !== undefined ? { radius: (p.radius as number) * s } : {}),
      ...(p.gap !== undefined ? { gap: (p.gap as number) * s } : {}),
      ...(p.dividers ? { dividers: true } : {}),
      align: group.align, dir: 'rtl',
    };
    el.h = estimateFactsHeight(el);
    return el;
  }
  const text = item.role === 'free' ? String(item.props.text ?? '') : textForRole(input.copy, item.role);
  if (!text) return null;
  const props = scaledTextProps(item.props, s);
  let el = {
    id: item.role, kind: 'text', role: item.role, text,
    x: left, y: 0, w: width, h: 0,
    ...props, align: group.align,
  } as TextElement;
  if (item.role === 'price' && input.copy.currency) {
    const cs = ((item.props.currencySize as number) ?? 24) * s;
    el.suffix = { text: input.copy.currency, size: cs, gap: 12 * s };
  }
  el = applyTreatment(el, input.treatment, s);
  el.h = estimateTextHeight(text, el.size, el.lineHeight, el.w, el.font);
  return el;
}

/** Card + layout + concept → one format's composition and its stacking metadata. */
export function composeFormat(card: StyleCardDefinition, layoutKey: string, format: FormatKey, input: ComposeInput): ComposeResult {
  const layout: LayoutVariant | undefined = card.layouts.find((l) => l.key === layoutKey) ?? card.layouts[0];
  if (!layout) throw new Error(`style card ${card.key} has no layout`);
  const spec = FORMATS[format];
  const W = spec.width, H = spec.height, s = W / 1080;

  const under: CompositionElement[] = [];
  const over: CompositionElement[] = [];
  for (const slot of layout.fixed) {
    const el = fixedElement(slot, format, W, H, s, input);
    if (!el) continue;
    if (el.kind === 'text' || el.kind === 'logo' || el.kind === 'facts') over.push(el);
    else under.push(el);
  }

  const groupEls: CompositionElement[] = [];
  const metaGroups: CompositionMeta['groups'] = [];
  for (const g of layout.groups) {
    const stacked = stackGroup(g, format, W, H, s, input);
    if ((input.treatment?.panel || layout.panelAlways) && layout.panelGroup === g.id && stacked.elements.length) {
      const pad = 36 * s;
      const panel: CompositionElement = {
        id: `panel-${g.id}`, kind: 'shape', shape: 'rect', x: 0, y: 0, w: 0, h: 0,
        fill: layout.panelColor ?? 'shade', fillOpacity: Math.min(0.5, layout.panelOpacity ?? 0.5), radius: Math.round(14 * s),
      };
      fitPanel(panel, stacked.elements, pad, W);
      groupEls.push(panel);
      stacked.meta.panelId = panel.id;
      stacked.meta.panelPad = pad;
    }
    groupEls.push(...stacked.elements);
    metaGroups.push(stacked.meta);
  }

  const palette = input.palette ?? BRAND_COLORS;
  const elements = [...under, ...groupEls, ...over].map((el) => withPalette(el, palette));
  return {
    composition: {
      schema: 1, format, width: W, height: H, background: roleHex(layout.background, palette), elements, ...(input.purpose ? { purpose: input.purpose } : {}),
      palette: [...new Set(Object.values(palette).map((h) => h.toUpperCase()))],
    },
    meta: { card: card.key, cardVersion: card.version, layout: layout.key, groups: metaGroups },
  };
}

const roleHex = <T extends ColorValue | undefined>(c: T, palette: Palette): T => (c && isBrandColor(c) ? (palette[c] as T) : c);

/** The element with every palette role written as the company's hex, so the renderer and the checks see real colours. */
function withPalette(el: CompositionElement, palette: Palette): CompositionElement {
  switch (el.kind) {
    case 'text':
      return { ...el, color: roleHex(el.color, palette),
        ...(el.underline ? { underline: { ...el.underline, color: roleHex(el.underline.color, palette) } } : {}),
        ...(el.suffix ? { suffix: { ...el.suffix, color: roleHex(el.suffix.color, palette) } } : {}) };
    case 'shape': return { ...el, fill: roleHex(el.fill, palette), stroke: roleHex(el.stroke, palette) };
    case 'shade': return { ...el, stops: el.stops.map((x) => ({ ...x, color: roleHex(x.color, palette) })) };
    case 'image': return el.border ? { ...el, border: { ...el.border, color: roleHex(el.border.color, palette) } } : el;
    case 'facts':
      return { ...el, color: roleHex(el.color, palette), labelColor: roleHex(el.labelColor, palette), iconColor: roleHex(el.iconColor, palette),
        fill: roleHex(el.fill, palette), stroke: roleHex(el.stroke, palette) };
    default: return el;
  }
}

function fitPanel(panel: CompositionElement, members: CompositionElement[], pad: number, W: number): void {
  const xs = members.map((m) => m.x), ys = members.map((m) => m.y);
  const x1s = members.map((m) => m.x + m.w), y1s = members.map((m) => m.y + m.h);
  panel.x = Math.max(0, Math.min(...xs) - pad);
  panel.y = Math.max(0, Math.min(...ys) - pad);
  panel.w = Math.min(W, Math.max(...x1s) + pad) - panel.x;
  panel.h = Math.max(...y1s) + pad - panel.y;
}

export function composeAll(card: StyleCardDefinition, layoutKey: string, formats: FormatKey[], input: ComposeInput) {
  const compositions: Partial<Record<FormatKey, Composition>> = {};
  const metas: Partial<Record<FormatKey, CompositionMeta>> = {};
  for (const f of formats) {
    const r = composeFormat(card, layoutKey, f, input);
    compositions[f] = r.composition;
    metas[f] = r.meta;
  }
  return { compositions, metas };
}

/**
 * Re-stack every group from measured block heights (px). Elements a person
 * moved by hand are not in any group's member list after the editor detaches
 * them, so re-flow never undoes a deliberate edit.
 */
export function reflow(comp: Composition, meta: CompositionMeta, heights: Record<string, number>): Composition {
  const els = comp.elements.map((e) => ({ ...e })) as CompositionElement[];
  const byId = new Map(els.map((e) => [e.id, e]));
  for (const g of meta.groups) {
    const members = g.members.map((m) => ({ el: byId.get(m.id), gapAfter: m.gapAfter })).filter((m) => m.el && !m.el.hidden) as
      { el: CompositionElement; gapAfter: number }[];
    for (const m of members) {
      const measured = heights[m.el.id];
      if (isContent(m.el) && measured !== undefined) m.el.h = Math.ceil(measured) + 2;
    }
    if (g.anchor === 'top') {
      let y = g.y;
      for (const m of members) { m.el.y = y; y += m.el.h + m.gapAfter; }
    } else {
      let y = g.y;
      for (let i = members.length - 1; i >= 0; i--) {
        const m = members[i]!;
        if (i < members.length - 1) y -= m.gapAfter;
        m.el.y = y - m.el.h;
        y = m.el.y;
      }
    }
    if (g.panelId) {
      const panel = byId.get(g.panelId);
      if (panel && members.length) fitPanel(panel, members.map((m) => m.el), g.panelPad ?? 36, comp.width);
    }
  }
  return { ...comp, elements: els };
}

/** Remove an element from every group (the editor calls this when a person drags it). */
export function detachFromGroups(meta: CompositionMeta, elementId: string): CompositionMeta {
  return {
    ...meta,
    groups: meta.groups.map((g) => ({ ...g, members: g.members.filter((m) => m.id !== elementId) })),
  };
}

/**
 * Bounding boxes of measured ink that overlap (text vs text, text vs logo).
 * `gap` < 0 tolerates a hairline touch (stacked lines sit close by design).
 */
export function collisions(
  boxes: { id: string; kind: string; x: number; y: number; w: number; h: number }[],
  gap = -2,
): [string, string][] {
  const out: [string, string][] = [];
  const solid = boxes.filter((b) => (b.kind === 'text' || b.kind === 'logo' || b.kind === 'facts') && b.w > 0 && b.h > 0);
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i]!, b = solid[j]!;
      const overlap = a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
      if (overlap) out.push([a.id, b.id]);
    }
  }
  return out;
}

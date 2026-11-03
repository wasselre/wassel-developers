/**
 * Checks on a rendered design, and the bounded repairs the AI pipeline may try
 * (never on a person's edit: those are reported, not changed).
 *
 * Rendered checks: fonts and pictures loaded, text overflow, overlapping text,
 * Meta's button areas, contrast on the real pixels, readable size, words on the
 * building (buildingCheck.ts). OCR and the observed fingerprint come from
 * ai.readRender; facts from claims.ts.
 */
import {
  collisions, colorHex, contrastRatio, FORMATS, layoutIssues, luminance, safeArea,
  type Composition, type CompositionElement, type FormatKey, type Issue, type MeasureResult, type ShadeElement, type TextElement,
} from './core/index.js';
import { wordsOnBuilding, type PlacedBuilding } from './buildingCheck.js';
import { medianColor } from './img.js';

const issue = (code: string, severity: Issue['severity'], ar: string, en: string, extra: Partial<Issue> = {}): Issue =>
  ({ code, severity, message_ar: ar, message_en: en, ...extra });

export interface RenderedCheck {
  issues: Issue[];
  overflow: string[];
  collisions: [string, string][];
  /** Lines too faint on what is behind them, with where their ink is (canvas px). */
  lowContrast: { id: string; ratio: number; box: { x: number; y: number; w: number; h: number } }[];
  contrast: Record<string, number>;
}

/** `building`: where the picture's building lands on this composition; `strict` for the AI's own design. */
export async function checkRendered(comp: Composition, measure: MeasureResult, png: Buffer,
  building?: { placed: PlacedBuilding[]; strict: boolean }): Promise<RenderedCheck> {
  const f = comp.format;
  const issues: Issue[] = [...layoutIssues(comp)];
  if (!measure.fonts) issues.push(issue('fonts_missing', 'error', 'لم تُحمَّل خطوط الهوية.', 'Brand fonts did not load.', { format: f }));
  if (!measure.images) issues.push(issue('images_missing', 'error', 'لم تُحمَّل صورة في التصميم.', 'A picture did not load.', { format: f }));

  const overflow = measure.elements.filter((e) => e.overflow && (e.kind === 'text' || e.kind === 'facts')).map((e) => e.id);
  for (const id of overflow) {
    issues.push(issue('text_overflow', 'error', 'نص أطول من مساحته.', 'Text is longer than its box.', { elementId: id, format: f }));
  }

  const boxes = measure.elements.map((e) => ({ id: e.id, kind: e.kind ?? '', ...(e.textBox ?? { x: e.x, y: e.y, w: e.w, h: e.h }) }));
  const hit = collisions(boxes);
  for (const [a, b] of hit) {
    issues.push(issue('collision', 'error', `نصان متداخلان (${a} و ${b}).`, `Overlapping text (${a} and ${b}).`, { elementId: a, format: f }));
  }

  const safe = safeArea(comp);
  const lowContrast: RenderedCheck['lowContrast'] = [];
  const contrast: Record<string, number> = {};
  for (const el of comp.elements) {
    if (el.kind !== 'text' || el.hidden) continue;
    const m = measure.elements.find((x) => x.id === el.id);
    const box = m?.textBox;
    if (!box) continue;
    // Out of Meta's button areas on paid stories (measured ink, not the box); an organic post is never an ad.
    if (safe.strict && (box.y < safe.top || box.y + box.h > comp.height - safe.bottom)) {
      issues.push(issue('safe_area_ink', 'error', 'نص داخل منطقة أزرار ميتا.', 'Text sits in Meta’s button area.', { elementId: el.id, format: f }));
    }
    const bg = await medianColor(png, box, { w: comp.width, h: comp.height });
    if (!bg) continue;
    const ratio = contrastRatio(colorHex(el.color), bg);
    contrast[el.id] = Math.round(ratio * 100) / 100;
    const large = el.size >= 36 || (el.size >= 28 && el.weight === 700);
    const min = large ? 3 : 4.5;
    if (ratio < min) {
      lowContrast.push({ id: el.id, ratio, box });
      issues.push(issue('low_contrast', ratio < min - 1 ? 'error' : 'warning',
        `تباين ضعيف للنص (${ratio.toFixed(1)}).`, `Low text contrast (${ratio.toFixed(1)}).`, { elementId: el.id, format: f }));
    }
  }
  // Details: the smallest words (the labels) set the bar; on a card or pill the fill is what they sit on.
  for (const el of comp.elements) {
    if (el.kind !== 'facts' || el.hidden || !el.items.length) continue;
    const box = measure.elements.find((x) => x.id === el.id)?.textBox;
    if (!box) continue;
    if (safe.strict && (box.y < safe.top || box.y + box.h > comp.height - safe.bottom)) {
      issues.push(issue('safe_area_ink', 'error', 'نص داخل منطقة أزرار ميتا.', 'Text sits in Meta’s button area.', { elementId: el.id, format: f }));
    }
    const panel = el.fill && (el.fillOpacity ?? 1) >= 0.85 && ['card', 'pills', 'band'].includes(el.style) ? colorHex(el.fill) : null;
    const bg = panel ?? await medianColor(png, box, { w: comp.width, h: comp.height });
    if (!bg) continue;
    const ratio = Math.min(contrastRatio(colorHex(el.color), bg), contrastRatio(colorHex(el.labelColor ?? el.color), bg));
    contrast[el.id] = Math.round(ratio * 100) / 100;
    const min = el.labelSize >= 36 ? 3 : 4.5;
    if (ratio < min) {
      lowContrast.push({ id: el.id, ratio, box });
      issues.push(issue('low_contrast', ratio < min - 1 ? 'error' : 'warning',
        `تباين ضعيف للتفاصيل (${ratio.toFixed(1)}).`, `Low contrast in the details (${ratio.toFixed(1)}).`, { elementId: el.id, format: f }));
    }
  }
  if (building) issues.push(...wordsOnBuilding(comp, measure, building.placed, building.strict).issues);
  return { issues, overflow, collisions: hit, lowContrast, contrast };
}

/**
 * One bounded repair step for the AI pipeline. Returns the changed composition
 * and what was done, or null when there is nothing this step can fix (then the
 * copy is shortened by the model or a person decides).
 */
export function repairStep(comp: Composition, rc: RenderedCheck): { comp: Composition; did: string[] } | null {
  const els = comp.elements.map((e) => ({ ...e })) as CompositionElement[];
  const did: string[] = [];
  const shrinkIds = new Set<string>([...rc.overflow, ...rc.collisions.flat()]);
  for (const el of els) {
    if (el.kind === 'facts' && shrinkIds.has(el.id)) {
      // Details shrink together: words, labels, icons and the space between them.
      const floor = FORMATS[comp.format].minTextPx;
      if (el.labelSize > floor + 1) {
        const k = Math.max(floor / el.labelSize, 0.9);
        el.size = Math.round(el.size * k); el.labelSize = Math.max(floor, Math.round(el.labelSize * k)); el.iconSize = Math.round(el.iconSize * k);
        if (el.gap !== undefined) el.gap = Math.round(el.gap * k);
        did.push(`shrank ${el.id} to ${el.size}px`);
      }
      continue;
    }
    if (el.kind !== 'text' || !shrinkIds.has(el.id)) continue;
    const t = el as TextElement;
    const floor = t.minSize ?? FORMATS[comp.format].minTextPx;
    if (t.size > floor + 1) {
      t.size = Math.max(floor, Math.round(t.size * 0.9));
      if (t.suffix) t.suffix = { ...t.suffix, size: Math.max(FORMATS[comp.format].minTextPx, Math.round(t.suffix.size * 0.9)) };
      did.push(`shrank ${t.id} to ${t.size}px`);
    }
  }
  if (rc.lowContrast.length) {
    for (const el of els) {
      if (el.kind === 'shade' && el.strength < 1.4) {
        el.strength = Math.min(1.4, Math.round((el.strength + 0.2) * 100) / 100);
        did.push(`shade ${el.id} to ${el.strength}`);
      }
    }
    // A card's shading fades towards the middle of the picture, where raising its strength does nothing: the
    // starting price moved up into the sky sat there (2026-11-03). Faint lines get a soft band of shade of their own,
    // drawn just under the first of them; the strength step above darkens it further on the next round.
    for (const band of scrimBands(els, rc.lowContrast, comp.width)) {
      if (els.some((e) => e.id === band.id)) continue;
      els.splice(Math.max(0, band.at), 0, band.el);
      did.push(`band ${band.id} behind ${band.ids.join(', ')}`);
    }
  }
  return did.length ? { comp: { ...comp, elements: els }, did } : null;
}

/** Soft full-width bands of shade behind faint lines that sit close together, dark under light words and light under dark ones. */
export function scrimBands(els: CompositionElement[], low: RenderedCheck['lowContrast'], width: number): { id: string; ids: string[]; at: number; el: ShadeElement }[] {
  const lines = low.map((l) => ({ ...l, el: els.find((e) => e.id === l.id) })).filter((l) => l.el && !l.el.hidden && l.box.h > 0)
    .sort((a, b) => a.box.y - b.box.y);
  const groups: (typeof lines)[] = [];
  for (const l of lines) {
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    const light = (x: (typeof lines)[number]) => x.el && (x.el.kind === 'text' || x.el.kind === 'facts') && luminance(colorHex(x.el.color)) > 0.4;
    if (g && last && l.box.y - (last.box.y + last.box.h) < 60 && light(l) === light(last)) g.push(l);
    else groups.push([l]);
  }
  return groups.map((g) => {
    const top = Math.min(...g.map((l) => l.box.y)), bottom = Math.max(...g.map((l) => l.box.y + l.box.h));
    // Tall and soft: a narrow band read as a grey stripe across a bright sky (design profile samples, 2026-11-03).
    const pad = Math.max(90, Math.round(bottom - top));
    const first = g[0].el!;
    const lightWords = (first.kind === 'text' || first.kind === 'facts') && luminance(colorHex(first.color)) > 0.4;
    const color = lightWords ? 'shade' : 'light';
    const id = `scrim-${first.id}`;
    const el: ShadeElement = {
      id, kind: 'shade', x: 0, y: Math.max(0, top - pad), w: width, h: bottom - top + 2 * pad, angle: 180, strength: 1,
      stops: [{ color, alpha: 0, at: 0 }, { color, alpha: 0.24, at: 22 }, { color, alpha: 0.42, at: 40 }, { color, alpha: 0.42, at: 60 }, { color, alpha: 0.24, at: 78 }, { color, alpha: 0, at: 100 }],
    };
    return { id, ids: g.map((l) => l.id), at: Math.min(...g.map((l) => els.findIndex((e) => e.id === l.id))), el };
  });
}

export function worstSeverity(issues: Issue[]): 'pass' | 'warn' | 'fail' {
  if (issues.some((i) => i.severity === 'error')) return 'fail';
  if (issues.length) return 'warn';
  return 'pass';
}

export function formatsOf(comps: Partial<Record<FormatKey, Composition>>): FormatKey[] {
  return (Object.keys(comps) as FormatKey[]).filter((k) => comps[k]);
}

// GENERATED from src/lib/studioDesigner/core/validate.ts by scripts/sync-designer-core.mjs. Edit that file and re-run the script.
/**
 * Runtime checks for compositions coming from the editor, the API or the AI.
 * `parseComposition` refuses anything that is not a well-formed composition
 * (the renderer never sees free-form model output). `layoutIssues` reports what
 * a person should fix or knowingly accept: off-canvas parts, text in Meta's
 * button areas, unreadable sizes, a stretched logo, off-palette colours.
 */
import { FORMATS, isColorValue, isFormatKey, isBrandColor, LOGO_ASPECT, safeArea } from './formats.js';
import { isIconKey } from './icons.js';
import type {
  ColorValue, Composition, CompositionElement, FactItem, FactKind, FormatKey, Issue, LogoVariant, TextRole,
} from './types.js';

const ELEMENT_KINDS = new Set(['image', 'text', 'logo', 'shape', 'shade', 'facts']);
const FACT_KINDS = new Set<FactKind>(['area', 'bedrooms', 'bathrooms', 'price', 'location', 'handover', 'units', 'payment', 'feature', 'distance']);
const MAX_FACTS = 16;
const TEXT_ROLES = new Set<TextRole>([
  'project', 'status', 'location', 'kicker', 'headline', 'sub', 'benefits', 'price_label', 'price',
  'currency', 'cta', 'domain', 'caption_note', 'plan_note', 'free',
]);
const LOGOS = new Set<LogoVariant>(['logo']);
const MAX_ELEMENTS = 80;
const MAX_TEXT = 600;

export class CompositionError extends Error {
  constructor(public readonly path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'CompositionError';
  }
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function finite(v: unknown, path: string, min = -100000, max = 100000): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new CompositionError(path, 'must be a finite number');
  if (v < min || v > max) throw new CompositionError(path, `must be between ${min} and ${max}`);
  return v;
}

function optFinite(v: unknown, path: string, min: number, max: number): number | undefined {
  return v === undefined || v === null ? undefined : finite(v, path, min, max);
}

function str(v: unknown, path: string, max = 200): string {
  if (typeof v !== 'string') throw new CompositionError(path, 'must be a string');
  if (v.length > max) throw new CompositionError(path, `is longer than ${max} characters`);
  return v;
}

function color(v: unknown, path: string) {
  if (!isColorValue(v)) throw new CompositionError(path, 'must be a brand colour name or #RRGGBB');
  return v;
}

function oneOf<T extends string | number>(v: unknown, allowed: readonly T[], path: string): T {
  if (!allowed.includes(v as T)) throw new CompositionError(path, `must be one of ${allowed.join(', ')}`);
  return v as T;
}

const ID = /^[a-zA-Z0-9_-]{1,64}$/;

function parseElement(raw: unknown, i: number): CompositionElement {
  const p = `elements[${i}]`;
  if (!isObj(raw)) throw new CompositionError(p, 'must be an object');
  const kind = raw.kind;
  if (typeof kind !== 'string' || !ELEMENT_KINDS.has(kind)) throw new CompositionError(`${p}.kind`, 'unknown element kind');
  const id = str(raw.id, `${p}.id`, 64);
  if (!ID.test(id)) throw new CompositionError(`${p}.id`, 'may contain only letters, digits, _ and -');
  const base = {
    id,
    name: raw.name === undefined ? undefined : str(raw.name, `${p}.name`, 80),
    x: finite(raw.x, `${p}.x`, -5000, 5000),
    y: finite(raw.y, `${p}.y`, -5000, 5000),
    w: finite(raw.w, `${p}.w`, 0, 6000),
    h: finite(raw.h, `${p}.h`, 0, 6000),
    rotation: optFinite(raw.rotation, `${p}.rotation`, -360, 360),
    opacity: optFinite(raw.opacity, `${p}.opacity`, 0, 1),
    locked: raw.locked === undefined ? undefined : Boolean(raw.locked),
    hidden: raw.hidden === undefined ? undefined : Boolean(raw.hidden),
  };
  switch (kind) {
    case 'image': {
      if (!isObj(raw.src)) throw new CompositionError(`${p}.src`, 'must be an object');
      const fileId = str(raw.src.fileId, `${p}.src.fileId`, 64);
      const provenance = raw.src.provenance === undefined
        ? undefined
        : oneOf(raw.src.provenance, ['photo', 'cgi', 'ai_edit', 'plan', 'unknown'] as const, `${p}.src.provenance`);
      const border = isObj(raw.border)
        ? {
            color: color(raw.border.color, `${p}.border.color`),
            width: finite(raw.border.width, `${p}.border.width`, 0, 40),
            sides: Array.isArray(raw.border.sides)
              ? raw.border.sides.map((s, j) => oneOf(s, ['top', 'right', 'bottom', 'left'] as const, `${p}.border.sides[${j}]`))
              : undefined,
          }
        : undefined;
      return {
        ...base,
        kind: 'image',
        src: { fileId, provenance },
        fit: oneOf(raw.fit ?? 'cover', ['cover', 'contain'] as const, `${p}.fit`),
        focusX: finite(raw.focusX ?? 50, `${p}.focusX`, 0, 100),
        focusY: finite(raw.focusY ?? 50, `${p}.focusY`, 0, 100),
        zoom: finite(raw.zoom ?? 1, `${p}.zoom`, 1, 4),
        blend: raw.blend === undefined ? undefined : oneOf(raw.blend, ['normal', 'multiply'] as const, `${p}.blend`),
        border,
      };
    }
    case 'text': {
      const role = raw.role as TextRole;
      if (!TEXT_ROLES.has(role)) throw new CompositionError(`${p}.role`, 'unknown text role');
      return {
        ...base,
        kind: 'text',
        role,
        text: str(raw.text, `${p}.text`, MAX_TEXT),
        font: oneOf(raw.font, ['Tajawal', 'Amiri'] as const, `${p}.font`),
        weight: oneOf(raw.weight, [400, 500, 700] as const, `${p}.weight`),
        size: finite(raw.size, `${p}.size`, 6, 400),
        lineHeight: finite(raw.lineHeight ?? 1.3, `${p}.lineHeight`, 0.8, 3),
        color: color(raw.color, `${p}.color`),
        align: oneOf(raw.align ?? 'right', ['right', 'left', 'center'] as const, `${p}.align`),
        valign: oneOf(raw.valign ?? 'top', ['top', 'middle', 'bottom'] as const, `${p}.valign`),
        dir: oneOf(raw.dir ?? 'rtl', ['rtl', 'ltr'] as const, `${p}.dir`),
        isolateNumbers: raw.isolateNumbers === undefined ? undefined : Boolean(raw.isolateNumbers),
        underline: isObj(raw.underline)
          ? {
              color: color(raw.underline.color, `${p}.underline.color`),
              width: finite(raw.underline.width, `${p}.underline.width`, 0, 20),
              offset: finite(raw.underline.offset ?? 8, `${p}.underline.offset`, 0, 60),
            }
          : undefined,
        minSize: optFinite(raw.minSize, `${p}.minSize`, 6, 400),
        letterSpacing: optFinite(raw.letterSpacing, `${p}.letterSpacing`, -5, 20),
        balance: raw.balance === undefined ? undefined : Boolean(raw.balance),
        suffix: isObj(raw.suffix)
          ? {
              text: str(raw.suffix.text, `${p}.suffix.text`, 40),
              size: finite(raw.suffix.size, `${p}.suffix.size`, 6, 400),
              weight: raw.suffix.weight === undefined ? undefined : oneOf(raw.suffix.weight, [400, 500, 700] as const, `${p}.suffix.weight`),
              color: raw.suffix.color === undefined ? undefined : color(raw.suffix.color, `${p}.suffix.color`),
              gap: optFinite(raw.suffix.gap, `${p}.suffix.gap`, 0, 80),
            }
          : undefined,
      };
    }
    case 'logo': {
      const variant = raw.variant as LogoVariant;
      if (!LOGOS.has(variant)) throw new CompositionError(`${p}.variant`, 'unknown logo variant');
      // The artwork is never distorted: height always follows the width.
      const aspect = typeof raw.aspect === 'number' && raw.aspect > 0.1 && raw.aspect < 20 ? raw.aspect : LOGO_ASPECT[variant];
      return { ...base, kind: 'logo', variant, aspect, h: base.w / aspect };
    }
    case 'shape':
      return {
        ...base,
        kind: 'shape',
        shape: oneOf(raw.shape, ['rect', 'line', 'frame'] as const, `${p}.shape`),
        fill: raw.fill === undefined ? undefined : color(raw.fill, `${p}.fill`),
        fillOpacity: optFinite(raw.fillOpacity, `${p}.fillOpacity`, 0, 1),
        stroke: raw.stroke === undefined ? undefined : color(raw.stroke, `${p}.stroke`),
        strokeWidth: optFinite(raw.strokeWidth, `${p}.strokeWidth`, 0, 60),
        strokeOpacity: optFinite(raw.strokeOpacity, `${p}.strokeOpacity`, 0, 1),
        radius: optFinite(raw.radius, `${p}.radius`, 0, 500),
      };
    case 'shade': {
      if (!Array.isArray(raw.stops) || raw.stops.length < 2 || raw.stops.length > 12) {
        throw new CompositionError(`${p}.stops`, 'needs 2 to 12 stops');
      }
      return {
        ...base,
        kind: 'shade',
        angle: finite(raw.angle ?? 180, `${p}.angle`, -360, 360),
        strength: finite(raw.strength ?? 1, `${p}.strength`, 0, 1.5),
        stops: raw.stops.map((s, j) => {
          if (!isObj(s)) throw new CompositionError(`${p}.stops[${j}]`, 'must be an object');
          return {
            color: color(s.color, `${p}.stops[${j}].color`),
            alpha: finite(s.alpha, `${p}.stops[${j}].alpha`, 0, 1),
            at: finite(s.at, `${p}.stops[${j}].at`, 0, 100),
          };
        }),
      };
    }
    case 'facts': {
      if (!Array.isArray(raw.items) || raw.items.length > MAX_FACTS) throw new CompositionError(`${p}.items`, `must be a list of at most ${MAX_FACTS}`);
      const items: FactItem[] = raw.items.map((it, j) => {
        const q = `${p}.items[${j}]`;
        if (!isObj(it)) throw new CompositionError(q, 'must be an object');
        const kind = it.kind as FactKind;
        if (!FACT_KINDS.has(kind)) throw new CompositionError(`${q}.kind`, 'unknown detail kind');
        if (it.icon !== undefined && !isIconKey(it.icon)) throw new CompositionError(`${q}.icon`, 'unknown icon');
        return {
          kind,
          ...(it.icon !== undefined ? { icon: it.icon } : {}),
          value: str(it.value, `${q}.value`, 60),
          ...(it.label !== undefined && it.label !== null ? { label: str(it.label, `${q}.label`, 60) } : {}),
        };
      });
      return {
        ...base,
        kind: 'facts',
        style: oneOf(raw.style, ['row', 'grid', 'card', 'pills', 'band', 'big', 'list'] as const, `${p}.style`),
        items,
        columns: optFinite(raw.columns, `${p}.columns`, 1, 6),
        font: oneOf(raw.font ?? 'Tajawal', ['Tajawal', 'Amiri'] as const, `${p}.font`),
        weight: oneOf(raw.weight ?? 500, [400, 500, 700] as const, `${p}.weight`),
        size: finite(raw.size, `${p}.size`, 6, 400),
        labelSize: finite(raw.labelSize, `${p}.labelSize`, 6, 400),
        iconSize: finite(raw.iconSize ?? 0, `${p}.iconSize`, 0, 400),
        color: color(raw.color, `${p}.color`),
        labelColor: raw.labelColor === undefined ? undefined : color(raw.labelColor, `${p}.labelColor`),
        iconColor: raw.iconColor === undefined ? undefined : color(raw.iconColor, `${p}.iconColor`),
        fill: raw.fill === undefined ? undefined : color(raw.fill, `${p}.fill`),
        fillOpacity: optFinite(raw.fillOpacity, `${p}.fillOpacity`, 0, 1),
        stroke: raw.stroke === undefined ? undefined : color(raw.stroke, `${p}.stroke`),
        radius: optFinite(raw.radius, `${p}.radius`, 0, 1000),
        gap: optFinite(raw.gap, `${p}.gap`, 0, 400),
        dividers: raw.dividers === undefined ? undefined : Boolean(raw.dividers),
        align: oneOf(raw.align ?? 'center', ['right', 'left', 'center'] as const, `${p}.align`),
        dir: oneOf(raw.dir ?? 'rtl', ['rtl', 'ltr'] as const, `${p}.dir`),
      };
    }
    default:
      throw new CompositionError(`${p}.kind`, 'unknown element kind');
  }
}

/** Throws CompositionError on anything malformed; returns a clean copy. */
export function parseComposition(raw: unknown, expectFormat?: FormatKey): Composition {
  if (!isObj(raw)) throw new CompositionError('composition', 'must be an object');
  if (raw.schema !== 1) throw new CompositionError('schema', 'must be 1');
  if (!isFormatKey(raw.format)) throw new CompositionError('format', 'unknown format');
  if (expectFormat && raw.format !== expectFormat) throw new CompositionError('format', `must be ${expectFormat}`);
  const spec = FORMATS[raw.format];
  if (raw.width !== spec.width || raw.height !== spec.height) {
    throw new CompositionError('size', `must be ${spec.width}×${spec.height} for ${spec.key}`);
  }
  if (!Array.isArray(raw.elements)) throw new CompositionError('elements', 'must be an array');
  if (raw.elements.length > MAX_ELEMENTS) throw new CompositionError('elements', `at most ${MAX_ELEMENTS}`);
  const elements = raw.elements.map((e, i) => parseElement(e, i));
  const ids = new Set<string>();
  for (const e of elements) {
    if (ids.has(e.id)) throw new CompositionError(`elements.${e.id}`, 'duplicate id');
    ids.add(e.id);
  }
  return {
    schema: 1,
    format: raw.format,
    width: spec.width,
    height: spec.height,
    background: color(raw.background ?? 'shade', 'background'),
    elements,
    ...(raw.purpose === 'organic' || raw.purpose === 'paid' ? { purpose: raw.purpose } : {}),
    ...(Array.isArray(raw.palette) ? { palette: (raw.palette as unknown[]).filter((h): h is string => typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h)).map((h) => h.toUpperCase()).slice(0, 12) } : {}),
  };
}

function issue(code: string, severity: Issue['severity'], ar: string, en: string, extra: Partial<Issue> = {}): Issue {
  return { code, severity, message_ar: ar, message_en: en, ...extra };
}

/** Inner rectangle of an element after rotation is ignored (rotation is rare and small). */
function within(e: CompositionElement, x0: number, y0: number, x1: number, y1: number): boolean {
  return e.x >= x0 - 0.5 && e.y >= y0 - 0.5 && e.x + e.w <= x1 + 0.5 && e.y + e.h <= y1 + 0.5;
}

/**
 * Static layout checks that need no rendering. Rendered checks (overflow,
 * collisions of measured text, contrast on real pixels, OCR) run in the worker.
 */
export function layoutIssues(comp: Composition): Issue[] {
  const spec = FORMATS[comp.format];
  const safe = safeArea(comp);
  const out: Issue[] = [];
  const f = comp.format;
  // A role, or one of the company's own colours the composer wrote in.
  const own = new Set(comp.palette ?? []);
  const onPalette = (c: ColorValue | undefined) => c === undefined || isBrandColor(c) || own.has(c.toUpperCase());
  if (!comp.elements.some((e) => e.kind === 'logo' && !e.hidden)) {
    out.push(issue('logo_missing', 'error', 'لا يوجد شعار الشركة في التصميم.', 'The company logo is missing.', { format: f }));
  }
  for (const e of comp.elements) {
    if (e.hidden) continue;
    const onCanvas = within(e, 0, 0, comp.width, comp.height);
    if (e.kind === 'text' || e.kind === 'logo' || e.kind === 'facts') {
      if (!onCanvas) {
        out.push(issue('off_canvas', 'error', 'عنصر يخرج عن حدود التصميم.', 'An element runs off the canvas.', { elementId: e.id, format: f }));
        continue;
      }
      if (!within(e, safe.side, safe.top, comp.width - safe.side, comp.height - safe.bottom)) {
        out.push(issue(
          'safe_area', safe.strict ? 'error' : 'warning',
          'نص أو شعار داخل منطقة أزرار ميتا أو قريب جدًا من الحافة.',
          'Text or logo sits in Meta’s button area or too close to the edge.',
          { elementId: e.id, format: f },
        ));
      }
    }
    if (e.kind === 'text') {
      if (e.size < spec.minTextPx) {
        out.push(issue('text_too_small', 'error', `حجم الخط ${Math.round(e.size)} أصغر من الحد المقروء ${spec.minTextPx}.`,
          `Text size ${Math.round(e.size)} is below the readable minimum ${spec.minTextPx}.`, { elementId: e.id, format: f }));
      }
      if (e.letterSpacing && /[؀-ۿ]/.test(e.text)) {
        out.push(issue('arabic_spacing', 'warning', 'تباعد الحروف لا يُستخدم مع العربية (قاعدة الهوية).',
          'Letter spacing is not used on Arabic (brand rule).', { elementId: e.id, format: f }));
      }
      if (/[٠-٩]/.test(e.text)) {
        out.push(issue('arabic_indic_numerals', 'warning', 'الأرقام هندية؛ المعتمد حاليًا الأرقام الغربية.',
          'Arabic-Indic numerals; Western numerals are the current standard.', { elementId: e.id, format: f }));
      }
      if (!e.text.trim()) {
        out.push(issue('empty_text', 'warning', 'نص فارغ.', 'Empty text box.', { elementId: e.id, format: f }));
      }
      if (!onPalette(e.color)) {
        out.push(issue('off_palette', 'warning', 'لون خارج لوحة الهوية.', 'Colour outside the brand palette.', { elementId: e.id, format: f }));
      }
    }
    if (e.kind === 'facts') {
      if (Math.min(e.size, e.labelSize) < spec.minTextPx) {
        out.push(issue('text_too_small', 'error', `حجم الخط ${Math.round(Math.min(e.size, e.labelSize))} أصغر من الحد المقروء ${spec.minTextPx}.`,
          `Text size ${Math.round(Math.min(e.size, e.labelSize))} is below the readable minimum ${spec.minTextPx}.`, { elementId: e.id, format: f }));
      }
      if (!e.items.length) out.push(issue('empty_text', 'warning', 'مجموعة تفاصيل فارغة.', 'Empty details group.', { elementId: e.id, format: f }));
      if (![e.color, e.labelColor, e.iconColor, e.fill, e.stroke].every(onPalette)) {
        out.push(issue('off_palette', 'warning', 'لون خارج لوحة الهوية.', 'Colour outside the brand palette.', { elementId: e.id, format: f }));
      }
    }
    if (e.kind === 'logo') {
      const expected = e.w / (e.aspect > 0 ? e.aspect : LOGO_ASPECT[e.variant]);
      if (Math.abs(expected - e.h) > 1) {
        out.push(issue('logo_distorted', 'error', 'الشعار مشوّه النسب.', 'The logo is distorted.', { elementId: e.id, format: f }));
      }
      if (e.w < (e.variant.startsWith('logo') ? 150 : 56)) {
        out.push(issue('logo_small', 'warning', 'الشعار صغير وقد لا يُقرأ.', 'The logo may be too small to read.', { elementId: e.id, format: f }));
      }
    }
    if ((e.kind === 'image' || e.kind === 'shade') && !within(e, -comp.width, -comp.height, comp.width * 2, comp.height * 2)) {
      out.push(issue('off_canvas', 'warning', 'عنصر بعيد عن حدود التصميم.', 'An element is far off the canvas.', { elementId: e.id, format: f }));
    }
  }
  if (!FORMATS[f].adPlacement) {
    out.push(issue('not_ad_format', 'warning', 'مقاس ١٦:١٩ لا يُرسل لإعلانات ميتا.', '16:19 is not sent to Meta ads.', { format: f }));
  }
  return out;
}

export function hasErrors(issues: Issue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}

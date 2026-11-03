// GENERATED from src/lib/studioDesigner/core/types.ts by scripts/sync-designer-core.mjs. Edit that file and re-run the script.
/**
 * Creative core — the shared vocabulary of the AI creative workspace.
 *
 * A design is an editable COMPOSITION per format (absolutely placed elements on
 * a fixed canvas). JPG/PNG files are only exports of it. The same composition is
 * rendered to HTML by `renderHtml.ts` in three places: the browser editor's
 * preview, the API's validation, and the worker's export — so a preview can
 * never disagree with the file that reaches Meta.
 *
 * This folder is pure TypeScript with no imports outside itself: the worker is a
 * standalone package and receives a generated copy (scripts/sync-designer-core.mjs).
 */

export type FormatKey = '9x16' | '4x5' | '16x19';

/** Palette roles. The company's Brand colours fill them (paletteFromBrand); custom hex is allowed but warned. */
export type BrandColor = 'light' | 'soft' | 'accent' | 'dark' | 'shade' | 'white' | 'black';
export type ColorValue = BrandColor | `#${string}`;

import type { IconKey } from './icons.js';

export type FontFamily = 'Tajawal' | 'Amiri';
export type FontWeight = 400 | 500 | 700;

export type LogoVariant = 'logo';

/** What a text element says, so wording edits can be shared across formats. */
export type TextRole =
  | 'project' | 'status' | 'location' | 'kicker' | 'headline' | 'sub' | 'benefits'
  | 'price_label' | 'price' | 'currency' | 'cta' | 'domain' | 'caption_note' | 'plan_note' | 'free';

interface ElementBase {
  /** Stable id: the same role keeps the same id across formats and versions. */
  id: string;
  name?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, clockwise. */
  rotation?: number;
  /** 0..1 */
  opacity?: number;
  locked?: boolean;
  hidden?: boolean;
}

export interface ImageSource {
  /** `files.id` of the picture (original photo/CGI or an AI-edited plate). */
  fileId: string;
  /** How the bytes came to be — never lost, also for human-replaced images. */
  provenance?: 'photo' | 'cgi' | 'ai_edit' | 'plan' | 'unknown';
}

export interface ImageElement extends ElementBase {
  kind: 'image';
  src: ImageSource;
  fit: 'cover' | 'contain';
  /** Focal point in % of the image (object-position). */
  focusX: number;
  focusY: number;
  /** 1 = fit; >1 zooms in around the focal point. */
  zoom: number;
  /** Multiply blend for plans drawn on paper. */
  blend?: 'normal' | 'multiply';
  border?: { color: ColorValue; width: number; sides?: ('top' | 'right' | 'bottom' | 'left')[] };
}

export interface TextElement extends ElementBase {
  kind: 'text';
  role: TextRole;
  text: string;
  font: FontFamily;
  weight: FontWeight;
  /** px on the export canvas */
  size: number;
  lineHeight: number;
  color: ColorValue;
  align: 'right' | 'left' | 'center';
  valign: 'top' | 'middle' | 'bottom';
  dir: 'rtl' | 'ltr';
  /** Wrap digit runs in an LTR isolate so «1,175,323 ر.س» never reorders. */
  isolateNumbers?: boolean;
  /** A thin rule under the text (CTA underline). */
  underline?: { color: ColorValue; width: number; offset: number };
  /** Minimum size the auto-fit may shrink to (readability floor). */
  minSize?: number;
  /** Letter spacing in px — never used on Arabic (brand rule); allowed for the Latin domain. */
  letterSpacing?: number;
  /** Balanced line breaks (headlines) before any shrinking. */
  balance?: boolean;
  /** A smaller trailing run on the same line, e.g. the currency after a price. */
  suffix?: { text: string; size: number; weight?: FontWeight; color?: ColorValue; gap?: number };
}

export interface LogoElement extends ElementBase {
  kind: 'logo';
  variant: LogoVariant;
  /** Width over height of the company's logo file. h is derived from w and it, so the logo is never distorted. */
  aspect: number;
}

export interface ShapeElement extends ElementBase {
  kind: 'shape';
  shape: 'rect' | 'line' | 'frame';
  fill?: ColorValue;
  fillOpacity?: number;
  stroke?: ColorValue;
  strokeWidth?: number;
  strokeOpacity?: number;
  radius?: number;
}

export interface GradientStop {
  color: ColorValue;
  /** 0..1 */
  alpha: number;
  /** 0..100 % */
  at: number;
}

export interface ShadeElement extends ElementBase {
  kind: 'shade';
  /** CSS angle in degrees (180 = top to bottom). */
  angle: number;
  stops: GradientStop[];
  /** 0..1 multiplier on every stop's alpha — the editor's "shading strength". */
  strength: number;
}

/** What a detail says, so a layout can pick the ones it has room for (2026-11-03). */
export type FactKind = 'area' | 'bedrooms' | 'bathrooms' | 'price' | 'location' | 'handover' | 'units' | 'payment' | 'feature' | 'distance';

/** One detail drawn as its own piece: an icon, a value and a short label. Built by code from verified facts. */
export interface FactItem {
  kind: FactKind;
  icon?: IconKey;
  value: string;
  label?: string;
}

/**
 * How a group of details is drawn (2026-11-03, after Riva and Al Ramz): row and
 * grid = icon over value over label; card = a grid on a rounded panel; pills =
 * rounded chips; band = one solid strip; big = large numbers with small labels;
 * list = icon beside the words, in columns (a features slide).
 */
export type FactsStyle = 'row' | 'grid' | 'card' | 'pills' | 'band' | 'big' | 'list';

export interface FactsElement extends ElementBase {
  kind: 'facts';
  style: FactsStyle;
  items: FactItem[];
  /** Columns for grid, card and list. */
  columns?: number;
  font: FontFamily;
  weight: FontWeight;
  /** px on the export canvas: the value, the small label and the icon box (0 = no icons). */
  size: number;
  labelSize: number;
  iconSize: number;
  color: ColorValue;
  labelColor?: ColorValue;
  iconColor?: ColorValue;
  /** The panel, band or pill behind the details. */
  fill?: ColorValue;
  fillOpacity?: number;
  stroke?: ColorValue;
  radius?: number;
  /** px between items. */
  gap?: number;
  /** Thin bars between the items of a row or band. */
  dividers?: boolean;
  align: 'right' | 'left' | 'center';
  dir: 'rtl' | 'ltr';
}

export type CompositionElement =
  | ImageElement | TextElement | LogoElement | ShapeElement | ShadeElement | FactsElement;

export type ElementKind = CompositionElement['kind'];

export interface Composition {
  schema: 1;
  format: FormatKey;
  width: number;
  height: number;
  background: ColorValue;
  /** Paint order: first = bottom. */
  elements: CompositionElement[];
  /** 'organic' for a post that never runs as an ad (2026-11-02): Meta's button areas do not apply. Unset = paid. */
  purpose?: 'paid' | 'organic';
  /** The company's colours the composer wrote in, so a check knows they are its own and not off the palette. */
  palette?: string[];
}

export type CompositionSet = Partial<Record<FormatKey, Composition>>;

/* ── Copy, claims and facts ──────────────────────────────────────────────── */

export interface CreativeCopy {
  project?: string;
  status?: string;
  location?: string;
  kicker?: string;
  headline: string;
  sub?: string;
  benefits?: string[];
  /** A writing profile's detail lines (2026-10-29): benefits drawn one per line, not joined with «·». */
  benefitsAsLines?: boolean;
  priceLabel?: string;
  /** Display string, e.g. «1,175,323» — must equal a fact value. */
  price?: string;
  currency?: string;
  cta: string;
  domain?: string;
  /** Meta primary text. */
  caption: string;
  /** Meta headline field (short). */
  metaHeadline?: string;
  /** Details a layout can draw as pieces (icon, value, label), built from verified facts by code (2026-11-03). */
  facts?: FactItem[];
}

/** One verified fact a design may state. */
export interface FactValue {
  key: string;
  /** Source table.field, e.g. all_projects.available_price_range.min */
  field: string;
  value: string | number | boolean | null;
  /** How it may be written in Arabic copy (formatted). */
  display?: string;
  label_ar?: string;
  label_en?: string;
}

export interface ProjectFacts {
  projectId: string;
  name: string;
  capturedAt: string;
  facts: FactValue[];
}

/** A claim on the design and the fact it rests on. */
export interface Claim {
  /** The wording shown (or a fragment of it). */
  wording: string;
  factKeys: string[];
  /** Where it appears: a text role or 'caption'. */
  where: string;
}

/* ── Style cards ─────────────────────────────────────────────────────────── */

export type StylePartKey =
  | 'mood' | 'color' | 'imagery' | 'typography' | 'voice' | 'composition' | 'graphics' | 'branding';

export interface StylePart {
  /** Human-readable direction (Arabic first, English second). */
  direction_ar: string;
  direction_en: string;
  /** Structured settings the composer and the checks read. */
  settings: Record<string, unknown>;
  allowed?: string[];
  prohibited?: string[];
}

export type StyleParts = Record<StylePartKey, StylePart>;

/** A value per format, with a default for formats not listed. */
export type PerFormat<T> = Partial<Record<FormatKey, T>> & { default: T };

/** Box as fractions of the canvas: [x, y, w, h]. */
export type FracBox = [number, number, number, number];

/** A fixed element of a layout (picture, shading, logo, frame, CTA, domain). */
export interface LayoutSlot {
  id: string;
  kind: ElementKind;
  /** Text role for text slots. */
  role?: TextRole;
  box: PerFormat<FracBox>;
  /** Props merged into the element. Text `size` is px on a 1080-wide canvas. */
  props?: Record<string, unknown>;
  /** Image slot index into the concept's image list. */
  imageIndex?: number;
  /** Optional slots disappear when their copy or asset is missing. */
  optional?: boolean;
}

/** One line of a stacked text group: a text role or a thin rule. */
export type GroupItem =
  | { kind: 'text'; role: TextRole; props: Record<string, unknown>; gapAfter: number; optional?: boolean }
  /** A thin rule; w = 0 spans the whole group width. Sizes in px on a 1080-wide canvas. */
  | { kind: 'rule'; id: string; w: number; h: number; color: ColorValue; opacity?: number; gapAfter: number }
  /**
   * Details drawn as pieces: the kinds it takes, in order, and at most `max` of
   * them; left out when fewer than `min` (default 2) exist. Props are element
   * props (sizes in px on a 1080-wide canvas).
   */
  | { kind: 'facts'; id: string; style: FactsStyle; pick: FactKind[]; max: number; min?: number; columns?: number; props: Record<string, unknown>; gapAfter: number };

/**
 * Texts that read as a column are stacked, not pinned: the composer guesses
 * their heights, the renderer measures them, and `reflow` re-stacks them so a
 * longer headline pushes the next line down instead of colliding with it.
 */
export interface TextGroup {
  id: string;
  anchor: 'top' | 'bottom';
  /** Fraction of the height where the group starts (top) or ends (bottom). */
  at: PerFormat<number>;
  /** [left, right] insets as fractions of the width. */
  inset: PerFormat<[number, number]>;
  align: 'right' | 'left' | 'center';
  items: GroupItem[];
  /**
   * Multiplies the items' text sizes in a format, and the gaps between them
   * (2026-10-26): the tall 9:16 uses its extra height for larger words and air
   * instead of leaving an empty middle. Absent = 1.
   */
  scale?: PerFormat<number>;
  gapScale?: PerFormat<number>;
}

export interface LayoutVariant {
  key: string;
  name_ar: string;
  name_en: string;
  /** Number of images the variant needs. */
  images: number;
  /** Text roles the copy must provide. */
  needs: TextRole[];
  /** The most text this layout holds (2026-11-01); absent = only the render checks limit it. */
  limits?: { headline_words?: number; benefit_lines?: number };
  /** 'features_slide': only ever the closing slide of a carousel, never a post's own layout (2026-11-03). */
  use?: 'features_slide';
  background: ColorValue;
  fixed: LayoutSlot[];
  groups: TextGroup[];
  /** Where the panel treatment goes when an experiment turns it on. */
  panelGroup?: string;
  panelColor?: ColorValue;
  panelOpacity?: number;
  /** A design profile that always draws the panel behind its words (2026-11-03), not only in an experiment. */
  panelAlways?: boolean;
}

/** Stacking metadata kept beside a composition so it can be re-flowed. */
export interface CompositionMeta {
  card: string;
  cardVersion: number;
  layout: string;
  groups: {
    id: string;
    anchor: 'top' | 'bottom';
    y: number;
    members: { id: string; gapAfter: number }[];
    panelId?: string;
    panelPad?: number;
  }[];
}

export interface StyleRequirements {
  minImages: number;
  needsPlan?: boolean;
  needsInterior?: boolean;
  /** Image kinds that suit the card, best first. */
  imageKinds: string[];
  /** Light (bright) imagery required, e.g. Sunlit. */
  brightImagery?: boolean;
}

export interface StyleCardDefinition {
  key: string;
  version: number;
  status: 'catalogued' | 'draft' | 'active' | 'retired';
  name_ar: string;
  name_en: string;
  summary_ar: string;
  summary_en: string;
  parts: StyleParts;
  layouts: LayoutVariant[];
  requirements: StyleRequirements;
  /** Example designs (paths in the owner's library or file ids). */
  examples: { label: string; source: string; note?: string }[];
}

/** A picture chosen for a concept, with its crop focus. */
export interface ConceptImage {
  fileId: string;
  provenance: ImageSource['provenance'];
  focusX?: number;
  focusY?: number;
  zoom?: number;
  /** Per-format plates (AI-reframed versions) when the original's shape does not fit. */
  plates?: Partial<Record<FormatKey, string>>;
}

export type Angle =
  | 'price' | 'units_left' | 'ready' | 'payment_plan' | 'location' | 'space' | 'lifestyle' | 'developer';

export const ANGLES: { key: Angle; ar: string; en: string; needsFact?: string[] }[] = [
  { key: 'price', ar: 'السعر', en: 'Price', needsFact: ['price_from'] },
  { key: 'units_left', ar: 'الوحدات المتبقية', en: 'Units left', needsFact: ['available_units'] },
  { key: 'ready', ar: 'جاهز للسكن', en: 'Ready now', needsFact: ['readiness'] },
  { key: 'payment_plan', ar: 'خطة الدفع', en: 'Payment plan', needsFact: ['payment_plan_summary'] },
  { key: 'location', ar: 'الموقع والحي', en: 'Location', needsFact: ['location'] },
  { key: 'space', ar: 'المساحات والغرف', en: 'Space & rooms', needsFact: ['area_range'] },
  { key: 'lifestyle', ar: 'نمط الحياة', en: 'Lifestyle' },
  { key: 'developer', ar: 'المطوّر', en: 'Developer', needsFact: ['developer'] },
];

/* ── Treatments (controlled overrides used by experiments) ───────────────── */

export interface Treatment {
  /** «bold Tajawal over picture» vs «Amiri with panel». */
  headlineFont?: 'amiri' | 'tajawal-bold';
  panel?: boolean;
}

export const EXPERIMENT_FONT_PANEL = {
  key: 'font-panel-1',
  question_ar: 'هل العنوان العريض بخط تجوال مباشرة فوق الصورة أفضل من عنوان الأميري مع لوحة؟',
  question_en: 'Does bold Tajawal directly over the picture beat the Amiri-with-panel treatment?',
  arms: {
    A: { headlineFont: 'tajawal-bold', panel: false } as Treatment,
    B: { headlineFont: 'amiri', panel: true } as Treatment,
  },
} as const;

/* ── Fingerprint (intended vs observed) ──────────────────────────────────── */

export interface Fingerprint {
  style_card?: string;
  layout?: string;
  headline_font?: string;
  panel?: boolean;
  text_position?: string;
  text_share?: string;
  lines?: number;
  numerals?: 'western' | 'arabic_indic' | 'none';
  image_kind?: string;
  image_count?: number;
  light?: string;
  price_shown?: boolean;
  angle?: string;
  [k: string]: unknown;
}

/* ── Validation ──────────────────────────────────────────────────────────── */

export type IssueSeverity = 'error' | 'warning';

export interface Issue {
  code: string;
  severity: IssueSeverity;
  message_ar: string;
  message_en: string;
  elementId?: string;
  format?: FormatKey;
}

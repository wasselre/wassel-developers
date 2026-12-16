/** Shared shapes of the reader. Page coordinates are PDF points with the origin
 *  at the top-left of the page, so they line up with a rendered image of it. */

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface TextItem {
  str: string;
  box: Box;
  /** Baseline angle in degrees: 0 reads left to right, 90 reads upwards. */
  angle: number;
  size: number;
  /** 'note' is a comment typed over the page in a PDF editor. */
  source: 'page' | 'note';
}

/** Every straight line on a page in flat arrays: a heavy page has 170,000. */
export interface VectorData {
  /** Layer names; index 0 is "no layer". */
  layers: string[];
  /** Colours as #rrggbb; index 0 is "unknown". */
  colors: string[];
  /** x0, y0, x1, y1 per segment. */
  xy: Float32Array;
  layer: Uint16Array;
  color: Uint16Array;
  /** Pen width in page points per segment; -1 is the outline of a filled shape, 0 unknown. */
  width: Float32Array;
  count: number;
}

export interface ImageBox {
  box: Box;
  /** Share of the page this image covers, 0 to 1. */
  cover: number;
}

export interface PageData {
  pageNumber: number;
  width: number;
  height: number;
  text: TextItem[];
  vector: VectorData;
  images: ImageBox[];
}

/** Which reader can prove values on a page. */
export type PageRoute = 'text' | 'vector' | 'vision';

export interface PageInventory {
  pageNumber: number;
  widthMm: number;
  heightMm: number;
  chars: number;
  arabicChars: number;
  segments: number;
  imageCover: number;
  layerCount: number;
  routes: PageRoute[];
}

export type PageKind =
  | 'cover'
  | 'info'
  | 'site_plan'
  | 'unit_layout'
  | 'floor_plan'
  /** A page that names its units in text: stack lists per tower, a schedule beside a plate. */
  | 'unit_list'
  /** A brochure page that describes one type: its code, area, bedrooms and how many units it has. */
  | 'type_sheet'
  | 'price_list'
  | 'legal'
  | 'brochure'
  | 'unknown';

export interface FileInventory {
  pageCount: number;
  producer: string | null;
  creator: string | null;
  layerCount: number;
  pages: PageInventory[];
}

/** A sentence the reader wrote about a value (not text the document printed): the key of its words
 *  in the app's language files (`evidence.<key>`), and the figures in it. */
export interface Explanation {
  key: string;
  values?: Record<string, string | number>;
}

/** One proposed value and exactly where it came from. */
export interface Evidence {
  fileId?: string;
  page: number;
  box?: Box;
  /** The text as the document prints it, or the reader's explanation in English (kept for exports). */
  printed: string;
  route: PageRoute | 'person';
  /** Page size in points, so a viewer can place the box on the page image. */
  pageWidth?: number;
  pageHeight?: number;
  /** The reader's explanation, shown in the person's language instead of `printed`. */
  explain?: Explanation[];
  /** The value was measured from the drawing, not printed in it. */
  measured?: boolean;
  /** The value this source gives when it differs from the unit's kept value (two files disagree). */
  value?: unknown;
}

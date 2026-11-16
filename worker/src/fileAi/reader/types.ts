/**
 * The S5 reading pipeline's parts. Each outside tool is an interface so the proof harness
 * (scripts/file-ai/compare-pipelines.mjs) and the tests can swap the OCR tool, the image model and
 * the PDF tools for fakes or alternatives without touching the pipeline.
 */

/** One unit the pipeline reads: a PDF page, a slide, a part of a Word file, an image. */
export interface PageUnit {
  /** 1-based, in reading order. */
  index: number;
  /** Where the text came from. */
  textSource: 'text' | 'ocr' | 'none';
  text: string;
  /** A small JPEG of the page or of its main picture, when one exists. */
  image: Buffer | null;
  /** Why the page needs looking at, or null when its text covers it. */
  visionReason: VisionReason | null;
  /** Filled by the image model for the pages that needed it. */
  note?: PageNote;
}

export type VisionReason = 'no_text' | 'little_text' | 'drawing' | 'table' | 'picture';

export interface PageNote {
  page: number;
  /** floor_plan, site_plan, map, table, photo, render, design, cover, text, other */
  kind: string;
  /** Text and numbers visible on the page that the text layer did not have. */
  visible_text: string;
  /** Project, building, unit, client or company names visible on the page. */
  names: string[];
  summary: string;
}

export interface OcrEngine {
  readonly name: string;
  /** Text recognised on a page image; empty when none. Never throws for an unreadable image. */
  recognize(image: Buffer, languages: string): Promise<string>;
}

export interface VisionReader {
  readonly name: string;
  readonly model: string;
  /** Notes for a batch of pages, one per page sent. */
  read(pages: Array<{ page: number; image: Buffer; text: string; reason: VisionReason }>, language: 'ar' | 'en'): Promise<PageNote[]>;
}

export interface PdfTools {
  readonly name: string;
  pageCount(pdf: string): Promise<number>;
  /** The text layer of pages first..last (inclusive), one string per page. */
  pageTexts(pdf: string, first: number, last: number): Promise<string[]>;
  /** JPEG renders of pages first..last at the given dpi, one per page. */
  renderPages(pdf: string, first: number, last: number, dpi: number): Promise<Buffer[]>;
}

/** Shrinks any picture to a bounded JPEG; null when it cannot be decoded. */
export type ImageShrinker = (bytes: Buffer, longEdgePx: number) => Promise<{ jpeg: Buffer; width: number; height: number } | null>;

export interface ReadStats {
  pages: number;
  textPages: number;
  ocrPages: number;
  visionPages: number;
  visionCalls: number;
  notesCalls: number;
  skippedImages: number;
  ms: number;
}

export interface ReadDocument {
  kind: 'pdf' | 'document' | 'image';
  pages: PageUnit[];
  /** Page images handed straight to the fill call (when few pages need looking at). */
  attach: Array<{ page: number; image: Buffer }>;
  /** The combined material for the fill call. */
  digest: string;
  stats: ReadStats;
}

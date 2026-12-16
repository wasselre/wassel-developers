/** One row of the reader's review table: a unit as read, where it was read, and what it would change. */
import type { BathroomKind, WashroomCounts } from './rules';

export type RowStatus = 'available' | 'reserved' | 'sold' | null;

export interface RowValues {
  code: string | null;
  building: string | null;
  floor: string | null;
  model: string | null;
  kind: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  area: number | null;
  priceBeforeTax: number | null;
  priceWithTax: number | null;
  status: RowStatus;
}
export type RowField = keyof RowValues;
export const ROW_FIELDS: readonly RowField[] = ['code', 'building', 'floor', 'model', 'kind', 'bedrooms', 'bathrooms', 'area', 'priceBeforeTax', 'priceWithTax', 'status'];

/** Where a value was read: a spot on a page (as shares of the page) or a cell of a sheet. */
export interface RowSource {
  fileName: string;
  /** 1-based page, or the sheet's row number for a spreadsheet. */
  page: number | null;
  sheet?: string;
  /** Shares of the page (0 to 1); null when the reader knows the page but not the spot. */
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  /** True for a box the AI gave and code could not check against the page's text. */
  approximate: boolean;
  /** What the page or cell prints. */
  printed: string;
  route: 'text' | 'drawing' | 'ai' | 'sheet';
}

export interface ReaderRow {
  key: string;
  values: RowValues;
  /** Fields the reader worked out rather than read: a price from the tax rate, a measured area, a code from the numbering rule. */
  calculated: RowField[];
  /** Per field, where it came from; `row` is the row as a whole. */
  sources: Partial<Record<RowField | 'row', RowSource>>;
  washrooms?: WashroomCounts | null;
  /** Reader notes a person should see, and flags a person must settle before the row can be saved. */
  notes: string[];
  flags: string[];
  /** The existing unit this row updates, and the values that would change. */
  unitId: string | null;
  ambiguousMatch: boolean;
  changes: Partial<Record<RowField, { from: unknown; to: unknown }>>;
  include: boolean;
  /** Values the person typed over; they survive re-applying the project's rules. */
  edits: Partial<RowValues>;
  /** Where two sources gave this unit different values: each value with where it was read, the kept one first. */
  alternatives?: Partial<Record<RowField, { value: string | number; source?: RowSource }[]>>;
  /** Fields whose disagreement the person settled by picking one of the alternatives. */
  decided?: RowField[];
  /** Fields a later file disagreed on after the person had typed a value: they need a new pick. */
  reopened?: RowField[];
}

export interface ReaderFileState {
  name: string;
  kind: 'pdf' | 'sheet' | 'image' | 'unread';
  pages: number;
  done: number;
  aiPages: number;
  failed: { page: number | null; message: string }[];
  status: 'waiting' | 'reading' | 'read' | 'partial' | 'failed' | 'not_read' | 'stopped';
  /** The file read (name, size and time changed), so a kept pause knows a same-name later upload from this one. */
  id?: string;
  /** When the run that wrote this state started (ms), to order two states of the same file. */
  run?: number;
  /** Pages whose AI steps were not done because the run stopped; they are read when the file continues. */
  pending?: number;
  /** When the refusal that left pages pending lifts (ISO); the reading continues by itself then. */
  retryAt?: string | null;
  /** Units from this file already saved to the project, so the card does not say the file had none. */
  saved?: number;
}

/** Kinds of file the reader does not read; they are kept as project files instead. */
export const UNREAD_EXTENSIONS = ['.dwg', '.dxf', '.ifc'];

export type { BathroomKind };

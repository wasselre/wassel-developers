import type { AreaEvaluationResult, AreaReading, RoomMeasurement } from './areas.ts';

/**
 * The unit and project vocabulary. Field names and option values are the ones
 * the Wassel and developer apps store, so a confirmed unit migrates as it is.
 */

export const UNIT_STATUSES = ['available', 'reserved', 'sold', 'under_construction'] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

export const UNIT_TYPES = ['شقة', 'دور', 'فيلا', 'تاون هاوس', 'دبلكس', 'بنتهاوس'] as const;
/** Kinds of unit plates mark that the product does not list yet: see MIGRATION.md. */
export const COMMERCIAL_TYPES = ['محل', 'مكتب'] as const;

/** The values a unit record can hold. Keys match `units.data` in the product. */
export interface UnitData {
  project_id?: string;
  block?: string | null;
  building_number?: string | null;
  unit_number?: number | null;
  /** The developer's own identifier when it is not a plain number: "TY01-H-0-1". */
  developer_unit_code?: string | null;
  unit_model?: string | null;
  unit_type?: string | null;
  unit_status?: UnitStatus | null;
  floor?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  unit_area?: number | null;
  /** The original legacy scalar when an applied policy changes the displayed unit_area. */
  source_unit_area?: number | null;
  total_price?: number | null;
  price_per_m2?: number | null;
  selected_price_area_m2?: number | null;
  area_price_basis?: AreaEvaluationResult['priceBasis']['basis'] | null;
  area_values?: AreaEvaluationResult['values'] | null;
  area_calculation?: Pick<AreaEvaluationResult, 'outputs' | 'problems' | 'priceBasis'> | null;
  /** Immutable reader facts and separate person-owned corrections, keyed by natural_key. */
  area_readings?: AreaReading[];
  room_measurements?: RoomMeasurement[];
  manual_area_readings?: AreaReading[];
  manual_room_measurements?: RoomMeasurement[];
  unit_components?: string[];
  unit_plan_ref?: string | null;
  notes?: string | null;
  [legalField: string]: unknown;
}

/** Owner's rule: never a unit without these four. */
export const FOUR_ESSENTIALS = ['unit_area', 'total_price', 'bedrooms', 'unit_type'] as const;

/** A proposal's notes a person should see but that need no decision before confirming. Every other
 *  entry in its conflicts is a flag: such a unit is confirmed one at a time, never in bulk. */
export const REVIEW_NOTES: ReadonlySet<string> = new Set([
  'area_measured_not_printed', 'read_by_ai', 'rooms_counted_by_ai', 'plot_number_nearby', 'no_site_plan_count_unknown', 'sold_by_floor',
  'floor_joined_below', 'unit_code_from_file_name', 'unit_listed_on_sheet', 'stack_range_expanded', 'unit_repeated_on_levels', 'unit_type_from_tint',
  'area_converted_from_sqft', 'area_range_printed', 'type_count_printed', 'rooms_counted_from_plate', 'plan_repeated_on_sheets', 'number_repeats_by_floor',
  'added_by_person', 'price_from_column', 'area_from_page_text',
]);

/** Notes that tell a person nothing they could act on: kept with the proposal, never shown. */
export const QUIET_NOTES: ReadonlySet<string> = new Set(['unit_listed_on_sheet']);

/** Flags a person settles by filling a field: choosing a kind settles "the drawing names no kind". */
const SETTLED_BY: Readonly<Record<string, keyof UnitData>> = { unit_type_unknown: 'unit_type' };

/** The flags still waiting for a person's decision on a unit with these values. `settled` names the
 *  flags another unit's state already answers (`settledFlags`). */
export function openFlags(conflicts: readonly string[], data: UnitData, settled: readonly string[] = []): string[] {
  return conflicts.filter((c) => {
    if (REVIEW_NOTES.has(c) || settled.includes(c)) return false;
    const field = SETTLED_BY[c];
    const value = field ? data[field] : undefined;
    return !(field && value !== null && value !== undefined && value !== '');
  });
}

export const isFlagged = (conflicts: readonly string[], data: UnitData = {}, settled: readonly string[] = []): boolean =>
  openFlags(conflicts, data, settled).length > 0;

/** What the flags below need of a proposal: its values, its state and where its evidence points. */
export interface FlaggedProposal {
  /** Its values as they stand: the reader's with the person's over them. */
  data: UnitData;
  /** The values the person typed. */
  edits?: UnitData;
  status: string;
  conflicts: readonly string[];
  evidence?: Readonly<Record<string, ReadonlyArray<{ fileId?: string; explain?: ReadonlyArray<{ key: string; values?: Readonly<Record<string, unknown>> }> }>>>;
}

/** The file a proposal was read from, by its plan reference ("<file id>:<page>"). */
export const fileOfPlan = (data: UnitData): string | null => String(data.unit_plan_ref ?? '').split(':')[0] || null;

const codeOf = (data: UnitData): string | null =>
  data.developer_unit_code ? String(data.developer_unit_code) : data.unit_number !== null && data.unit_number !== undefined ? String(data.unit_number) : null;

/** What the reader measured for the whole of a sheet that may show two homes: each home's are the person's. */
const SHEET_TOTALS = ['unit_area', 'bedrooms', 'bathrooms'] as const;

/**
 * Flags answered by what a person did to other units: "possibly the same plan" once every sheet it
 * cites is excluded, a repeated number once its partners are excluded, renumbered or identified by
 * floor or building, and "this sheet may show two homes" once a second unit stands on the same sheet
 * and the person has typed this one's own area and room counts over the sheet's totals.
 */
export function settledFlags(proposal: FlaggedProposal, all: readonly FlaggedProposal[]): string[] {
  const settled: string[] = [];
  const others = all.filter((other) => other !== proposal);
  const allExcluded = (partners: readonly FlaggedProposal[]): boolean => partners.length > 0 && partners.every((p) => p.status === 'rejected');
  if (proposal.conflicts.includes('possibly_same_plan')) {
    const cited = new Set((proposal.evidence?.unit_area ?? []).flatMap((e) => (e.explain?.[0]?.key === 'samePlanAlike' ? [`${e.fileId}:${e.explain[0].values?.page}`] : [])));
    if (allExcluded(others.filter((other) => cited.has(String(other.data.unit_plan_ref ?? ''))))) settled.push('possibly_same_plan');
  }
  if (proposal.conflicts.includes('number_in_two_files')) {
    // Settled once no other file carries this number, or every partner is excluded or carries
    // another building than this one (the person renumbered them or gave each its building).
    const code = codeOf(proposal.data);
    const file = fileOfPlan(proposal.data);
    const partners = others.filter((other) => code !== null && codeOf(other.data) === code && fileOfPlan(other.data) !== file);
    const answered = (other: FlaggedProposal): boolean => other.status === 'rejected'
      || (!!proposal.data.building_number && !!other.data.building_number && other.data.building_number !== proposal.data.building_number);
    if (!partners.length || partners.every(answered)) settled.push('number_in_two_files');
  }
  if (proposal.conflicts.includes('number_on_two_sheets')) {
    const code = codeOf(proposal.data);
    const file = fileOfPlan(proposal.data);
    const partners = others.filter((other) => code !== null && file !== null && codeOf(other.data) === code
      && fileOfPlan(other.data) === file && other.data.unit_plan_ref !== proposal.data.unit_plan_ref);
    const answered = (other: FlaggedProposal): boolean => other.status === 'rejected'
      || (!!proposal.data.floor && !!other.data.floor && other.data.floor !== proposal.data.floor)
      || (!!proposal.data.building_number && !!other.data.building_number && other.data.building_number !== proposal.data.building_number);
    if (!partners.length || partners.every(answered)) settled.push('number_on_two_sheets');
  }
  const ownValues = SHEET_TOTALS.every((field) => proposal.data[field] === null || proposal.data[field] === undefined || field in (proposal.edits ?? {}));
  if (proposal.conflicts.includes('sheet_may_show_two_homes') && proposal.data.unit_plan_ref && ownValues
    && others.some((other) => other.status !== 'rejected' && other.data.unit_plan_ref === proposal.data.unit_plan_ref)) {
    settled.push('sheet_may_show_two_homes');
  }
  return settled;
}

/** A value's provenance in `document_sources`: a figure measured off a drawing, not printed in it. */
export const MEASURED_SOURCE = 'measured_from_drawing';

export function missingEssentials(data: UnitData): string[] {
  return FOUR_ESSENTIALS.filter((key) => {
    const value = data[key];
    return value === null || value === undefined || value === '';
  });
}

/** A drawing's room label to the app's `unit_components` option value. */
export const ROOM_COMPONENTS: Readonly<Record<string, string>> = {
  'LIVING': 'صالة جلوس',
  'HALL': 'صالة جلوس',
  'MAJLIS': 'مجلس',
  'DINING': 'صالة طعام',
  'MAIDS': 'غرفة خادمة',
  'MAID': 'غرفة خادمة',
  'DRIVER': 'غرفة سائق',
  'BALCONY': 'بلكونة',
  'KITCHEN': 'مطبخ',
  'LAUNDRY': 'غرفة غسيل',
  'LAUN': 'غرفة غسيل',
  'DRESS': 'ملابس',
  'ROOF': 'سطح',
  'TERRACE': 'تراس',
  'STORAGE': 'مستودع',
  'STORE': 'مستودع',
  'LIFT': 'مصعد',
  'GARDEN': 'حديقة',
  'MASTER': 'غرفة-نوم-رييسية',
};

/** Floors as sheets print them, to the app's `floor` option values. */
const PRINTED_FLOORS: Readonly<Record<string, string>> = {
  'الارضي': 'ارضي',
  'ارضي': 'ارضي',
  'الاول': 'اول',
  'اول': 'اول',
  'الثاني': 'ثاني',
  'ثاني': 'ثاني',
  'الثالث': 'ثالث',
  'ثالث': 'ثالث',
  'الرابع': '4',
  'الخامس': '5',
  'السادس': '6',
  'السابع': '7',
  'الثامن': '8',
  'التاسع': '9',
  'العاشر': '10',
  'الملحق': 'الروف',
  'ملحق': 'الروف',
  'الروف': 'الروف',
  'روف': 'الروف',
};

/** Kinds of home as sheets and readers name them, to the app's `unit_type` option values. */
const PRINTED_KINDS: ReadonlyArray<[RegExp, string]> = [
  [/TOWN\s*HOUSE|تاون\s*هاوس/i, 'تاون هاوس'],
  [/PENT\s*HOUSE|بنت\s*هاوس/i, 'بنتهاوس'],
  [/DUPLEX|دوبلكس|دبلكس/i, 'دبلكس'],
  [/\bVILLAS?\b|فيلا|فلة/i, 'فيلا'],
  [/\bAPARTMENTS?\b|\bAPTS?\b|\bFLATS?\b|شقة|شقه/i, 'شقة'],
  [/\bFLOOR\b|دور/i, 'دور'],
];

/** The app's unit_type value for a printed kind of home. Unknown wording is kept as printed. */
export function kindOption(printed: string): string {
  const cleaned = printed.trim();
  return PRINTED_KINDS.find(([re]) => re.test(cleaned))?.[1] ?? cleaned;
}

const NUMBERED_FLOORS = ['ارضي', 'اول', 'ثاني', 'ثالث'] as const;

/** The app's floor value for a printed floor ("الأول", "29th floor", "L02", "Level 7"). Unknown wording is kept as printed. */
export function floorOption(printed: string): string {
  const cleaned = printed.trim().replace(/[أإآ]/g, 'ا').replace(/^(الدور|دور|الطابق|طابق)\s+/, '');
  const named = PRINTED_FLOORS[cleaned];
  if (named) return named;
  const numbered = /^(?:FLOOR|LEVEL|LVL|FL\.?)?\s*L?(\d{1,2})(?:ST|ND|RD|TH)?\s*(?:FLOOR|LEVEL|FL\.?)?$/i.exec(cleaned);
  if (numbered) {
    const n = Number(numbered[1]);
    return NUMBERED_FLOORS[n] ?? String(n);
  }
  return printed.trim();
}

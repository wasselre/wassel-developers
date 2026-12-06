/**
 * What the project reader asks Claude, and the shapes it must answer in. The page prompt is
 * Wassel Project Studio's (2e202c3, server/ai.ts), proven on the owner's test set (16 Nov),
 * with two additions from the owner's review: every unit row carries the box it was read
 * from, so the review table can show a marked close-up, and the room count separates the
 * kinds of washroom, so each project can choose which ones count as bathrooms.
 */
import { z } from 'zod';

/** Where on the page a row was read, as shares of the page's width and height (0 to 1). */
export const BoxSchema = z.object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() }).nullable();

export const DOCUMENT_TYPES = ['price_list', 'floor_plan', 'brochure', 'availability', 'fal_license', 'deed', 'building_permit', 'sorting_report', 'other'] as const;

export const PageReadSchema = z.object({
  document_type: z.enum(DOCUMENT_TYPES),
  summary: z.string(),
  fields: z.array(z.object({ field_name: z.string(), printed_label: z.string(), value: z.string(), confidence: z.enum(['high', 'medium', 'low']) })),
  units: z.array(z.object({
    building: z.string(),
    unit: z.string(),
    unit_model: z.string(),
    floor: z.string(),
    unit_kind: z.string(),
    bedrooms: z.number().nullable(),
    bathrooms: z.number().nullable(),
    area_m2: z.number().nullable(),
    price_sar: z.number().nullable(),
    price_includes_tax: z.boolean().nullable(),
    status: z.enum(['available', 'reserved', 'sold', 'unknown']),
    printed_row: z.string(),
    box: BoxSchema,
  })),
});
export type PageRead = z.infer<typeof PageReadSchema>;

export const READ_SYSTEM = `You read one page of a Saudi real-estate project's documents and record exactly what it states.

Decide what document this page is (${DOCUMENT_TYPES.join(', ')}). For a licence, deed, permit or report, return its identifying fields (number, dates, issuer, parcel, activity) in fields.

Rules:
- Copy each value exactly as printed. Keep Hijri dates, identifiers and slashes as they appear.
- printed_label is the label as it appears on the page, in its own language.
- Return only what you can actually see. Never infer a value.
- Never return the name, national ID, phone number or address of an individual person. Company names are fine.
- Use confidence "low" when a stamp, fold or poor scan makes a value hard to read.

If the page lists units (a price list, an availability sheet, a sorting table), return one entry in units for every row:
- Use an empty string or null for anything the row does not state. Never carry a value down from another row unless the sheet merges that cell.
- status is "sold", "reserved" or "available" only when the sheet states it by a word, a legend, a highlight or a strike-through; otherwise "unknown".
- price_sar is the unit's own full price; a "starting from" price is null. price_includes_tax is true only when the column or note says the price includes tax (شامل الضريبة, incl. VAT), false when it says before tax, null when it does not say.
- printed_row is the row's text as printed.
- box is the rectangle around that row on the page, as fractions of the page width and height from the top-left corner (0 to 1).

If the page is the floor plan of one home, use document_type "floor_plan" and return exactly one entry with what the sheet states: unit is its number or code alone as printed (no word such as APT, UNIT or شقة), empty when none; building, floor, unit_model and unit_kind as printed; area_m2 the home's total area as printed; bedrooms and bathrooms only when stated in words or figures (never count drawn rooms here); box around the title or the printed area.
A floor plate of several homes uses document_type "floor_plan" and lists every numbered box ("425-525" is two units, one per listed level), typed by its legend colour when a legend says so; never invent a unit for a box with no number, circulation, services or amenities.
Pages that show no units return an empty units array.`;

export const RoomCountSchema = z.object({
  is_floor_plan: z.boolean(),
  bedrooms: z.number().int(),
  full_bathrooms: z.number().int(),
  ensuite_bathrooms: z.number().int(),
  guest_toilets: z.number().int(),
  maid_bathrooms: z.number().int(),
  kitchens: z.number().int(),
  living_rooms: z.number().int(),
  maid_rooms: z.number().int(),
  balconies: z.number().int(),
  notes: z.string(),
});
export type RoomCount = z.infer<typeof RoomCountSchema>;

export const COUNT_SYSTEM = `You count the rooms of one residential unit on an architectural floor plan, by kind.
Count what is drawn, not only what is labelled. A shower tray or bathtub with a toilet makes a full bathroom (ensuite_bathrooms says how many of those open only from a bedroom); a toilet and basin without either is a guest toilet; a washroom inside or opening from the maid's or driver's room is a maid bathroom, whatever its fixtures. A bedroom is a room drawn with a bed, the master bedroom included. Count kitchens, living or majlis rooms, maid's rooms and balconies the same way. Count every level shown for this unit. If the sheet shows several units, count only the single largest and say so in notes. If it is not a floor plan, set is_floor_plan to false and every count to 0.`;

export const FIELDS = ['unit_code', 'building', 'floor', 'unit_model', 'unit_kind', 'bedrooms', 'bathrooms', 'area', 'price_before_tax', 'price_with_tax', 'status'] as const;
const Col = z.number().int().nullable();
export const SheetMapSchema = z.object({
  sheet: z.string(),
  header_row: z.number().int(),
  columns: z.object(Object.fromEntries(FIELDS.map((f) => [f, Col])) as Record<(typeof FIELDS)[number], typeof Col>),
  area_unit: z.enum(['m2', 'sqft']),
  carry_down: z.array(z.number().int()),
  status_values: z.array(z.object({ printed: z.string(), meaning: z.enum(['available', 'reserved', 'sold', 'unknown']) })),
  notes: z.string(),
});
export type SheetMap = z.infer<typeof SheetMapSchema>;

export const SHEET_SYSTEM = `You map the columns of a real-estate developer's unit or price list spreadsheet. You see the first and last rows of every sheet with 0-based row and column indexes, and for short columns every distinct value the column holds.
Find the sheet and header row that list individual units and the column for each field. Map a column only when its header or contents clearly mean that field; otherwise null. A price column is price_with_tax only if its header says tax is included ("شامل الضريبة", "incl. VAT"); a plain price is price_before_tax. List carry_down columns whose blank cells repeat the value above. Map every distinct status word given for the status column to its meaning; a word you cannot place is "unknown". Title, blank and totals rows are not units.`;

/** The project's own facts, for the "Add project" flow. Every value is what the files state, or null. */
/** Text facts are an empty string when not printed: the API allows at most 16 nullable fields per schema (release review RV-12). */
export const ProjectReadSchema = z.object({
  project_name: z.string(),
  developer_name: z.string(),
  city: z.string(),
  district: z.string(),
  maps_url: z.string(),
  project_status: z.string(),
  construction_status: z.string(),
  unit_types: z.array(z.string()),
  amenities: z.array(z.string()),
  unit_count: z.number().nullable(),
  handover_date: z.string(),
  payment_plan_summary: z.string(),
  down_payment_percent: z.number().nullable(),
  during_construction_percent: z.number().nullable(),
  on_handover_percent: z.number().nullable(),
  post_handover_months: z.number().nullable(),
  offplan_license_number: z.string(),
  ad_license_number: z.string(),
  escrow_bank: z.string(),
  project_consultant: z.string(),
  evidence: z.array(z.object({ field: z.string(), file: z.string(), page: z.number().nullable(), printed: z.string() })),
});

export const PROJECT_SYSTEM = `You read a Saudi real-estate project's files (a brochure, a price list, licences) and record the project's own facts, for a sales team adding the project to its system.

Rules:
- Record only what the files state. Never guess, never fill from general knowledge. A text fact that is not printed is an empty string, a number that is not printed is null, and a list is empty.
- project_name: the project's marketed name as printed, in the language it is printed in; if both Arabic and English are printed, give "Arabic / English".
- developer_name: the developer (المطور), not the marketer, broker or consultant.
- project_status, construction_status, unit_types and amenities: choose ONLY from the option lists given with the files, copying the option exactly. If none fits, use null or leave it out.
- handover_date: as YYYY-MM-DD; a month alone is the 1st of that month; a quarter or a year alone is null, and put the printed words in payment_plan_summary only if they describe payment.
- Percentages are numbers 0-100. post_handover_months is a count of months.
- unit_count: the total number of units the project has, only when printed as a total.
- maps_url: a Google Maps or similar link only when printed in full.
- Arabic-Indic digits become Western digits.
- evidence: one entry per fact you recorded: the field name, the file name, the page number (null for a spreadsheet), and the printed words you read it from (short).`;

/**
 * Property management's portfolio import (owner brief, 6 Dec 2026): any CSV or Excel file an office keeps,
 * mapped to the import's own columns (src/lib/propertyManagement/csv.ts, IMPORT_COLUMNS). Code reads every
 * row and shapes every value; the AI only says which column is which. A column of -1 means "not in the file"
 * (the API allows few nullable fields per schema, so no nulls here).
 */
export const IMPORT_FIELDS = ['key', 'building', 'building_number', 'unit_ref', 'unit_label', 'floor', 'area', 'bedrooms', 'owner_name', 'owner_phone',
  'owner_id_type', 'owner_id_number', 'owner_share', 'owner_since', 'tenant_name', 'tenant_phone', 'tenant_id_type', 'tenant_id_number', 'lease_number',
  'lease_start', 'lease_end', 'annual_rent', 'payment_cycle', 'deposit', 'ejar_number'] as const;
export const ImportMapSchema = z.object({
  sheet: z.string(),
  header_row: z.number().int(),
  columns: z.array(z.object({ field: z.enum(IMPORT_FIELDS), column: z.number().int(), confidence: z.enum(['high', 'medium', 'low']) })),
  payment_cycle_values: z.array(z.object({ printed: z.string(), meaning: z.enum(['monthly', 'quarterly', 'semiannual', 'annual', 'unknown']) })),
  id_type_values: z.array(z.object({ printed: z.string(), meaning: z.enum(['national_id', 'iqama', 'passport', 'commercial_registration', 'other', 'unknown']) })),
  date_order: z.enum(['dmy', 'mdy', 'ymd']),
  notes: z.string(),
});
export type ImportMap = z.infer<typeof ImportMapSchema>;

export const IMPORT_SYSTEM = `You map the columns of a Saudi property management office's spreadsheet (units, owners, tenants and leases; Arabic or English, often messy) to an import's fields. You see the first and last rows of every sheet with 0-based row and column indexes, and for short columns every distinct value the column holds.
Find the sheet and header row that list one unit per row, then give one entry per field you can place: its 0-based column and your confidence. Use column -1 for a field the file does not have. Map a column only when its header or its values clearly mean that field; extra columns (notes, colours, internal codes) map to nothing.
Fields: key (the office's own unique row id, rarely present), building (building or tower name), building_number, unit_ref (a code from the developer's inventory, rarely present), unit_label (the unit's name or number as the office writes it), floor, area (square metres), bedrooms, owner_name, owner_phone, owner_id_type, owner_id_number, owner_share (percent), owner_since (date), tenant_name, tenant_phone, tenant_id_type, tenant_id_number, lease_number (the office's contract number), lease_start, lease_end, annual_rent (the yearly rent; if only a monthly rent column exists, leave annual_rent as -1 and say so in notes), payment_cycle, deposit, ejar_number (the Ejar platform contract number).
Map every distinct value of the payment-cycle column to monthly, quarterly, semiannual or annual ("12 دفعة" is monthly, "دفعتين" semiannual), and of ID-type columns to national_id, iqama, passport, commercial_registration or other; a value you cannot place is "unknown". Say whether dates are day-first (dmy), month-first (mdy) or year-first (ymd), judging from the values. Title, blank and totals rows are not units. Notes: one or two short sentences on anything the person should check, in the language of the request.`;

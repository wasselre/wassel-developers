/**
 * Words for the Ejar details forms (docs/ejar-details-forms.md). The values are Ejar's own keys, as the database
 * stores them (migration 20261122100000) and the connector sends them; the Arabic and English beside each are our
 * wording for the screen, not Ejar's published labels.
 */
import { UNIT_TYPES } from '@/lib/ejar/types';
import { pmError } from '@/lib/propertyManagement/labels';

export type Words = Record<string, [string, string]>;

/** Ejar's property types (app_pm_buildings.ejar_property_type). */
export const PROPERTY_TYPES: Words = {
  building: ['عمارة', 'Building'], villa: ['فيلا', 'Villa'], tower: ['برج', 'Tower'], plaza: ['بلازا', 'Plaza'],
  shopping_mall: ['مركز تسوق', 'Shopping mall'], land: ['أرض', 'Land'], factory: ['مصنع', 'Factory'],
  rest_house: ['استراحة', 'Rest house'], farm: ['مزرعة', 'Farm'], other: ['أخرى', 'Other'],
};

/** Ejar's property uses (app_pm_buildings.ejar_property_usage). */
export const PROPERTY_USAGES: Words = {
  residential_families: ['سكني عائلي', 'Residential, families'], residential_singles: ['سكني أفراد', 'Residential, singles'],
  commercial: ['تجاري', 'Commercial'], mixed: ['مختلط (سكني وتجاري)', 'Mixed (residential and commercial)'],
  communal_housing: ['سكن جماعي', 'Communal housing'], industrial: ['صناعي', 'Industrial'], agricultural: ['زراعي', 'Agricultural'],
};

/** Ejar's title deed types (app_pm_buildings.deed_type). */
export const DEED_TYPES: Words = {
  electronic_title_deed: ['صك إلكتروني', 'Electronic deed'], real_estate_registry_title_deed: ['صك السجل العقاري', 'Real estate registry deed'],
  paper_title_deed: ['صك ورقي', 'Paper deed'], hojjat: ['حجة استحكام', 'Hojjat'], other: ['أخرى', 'Other'],
};

/** Ejar's unit uses (app_pm_units.ejar_unit_usage). */
export const UNIT_USAGES: Words = {
  residential_families: ['سكني عائلي', 'Residential, families'], residential_singles: ['سكني أفراد', 'Residential, singles'],
  commercial: ['تجاري', 'Commercial'], communal_housing: ['سكن جماعي', 'Communal housing'],
};

/** Ejar's 41 unit types (app_pm_units.ejar_unit_type), in the connector's order. */
export const UNIT_TYPE_WORDS: Words = {
  kiosk: ['كشك', 'Kiosk'], shop: ['محل', 'Shop'], workshop: ['ورشة', 'Workshop'], land_lot: ['قطعة أرض', 'Land lot'],
  fenced_land_lot: ['أرض مسوّرة', 'Fenced land lot'], station: ['محطة', 'Station'], office_space: ['مكتب', 'Office space'],
  warehouse: ['مستودع', 'Warehouse'], trade_exhibition: ['معرض تجاري', 'Trade showroom'], atm: ['صراف آلي', 'ATM'],
  cinema: ['سينما', 'Cinema'], power_substation: ['محطة كهرباء فرعية', 'Power substation'], telecom_tower: ['برج اتصالات', 'Telecom tower'],
  hotel: ['فندق', 'Hotel'], car_parking: ['موقف سيارات', 'Car park'], plaza: ['بلازا', 'Plaza'], shopping_mall: ['مركز تسوق', 'Shopping mall'],
  floor: ['دور', 'Floor'], apartment: ['شقة', 'Apartment'], villa: ['فيلا', 'Villa'], building: ['عمارة', 'Building'], tower: ['برج', 'Tower'],
  other: ['أخرى', 'Other'], duplex: ['دوبلكس', 'Duplex'], studio: ['استوديو', 'Studio'], secondary_apartment: ['شقة ثانوية', 'Secondary apartment'],
  apartment_extension: ['ملحق شقة', 'Apartment annex'], floor_extension: ['ملحق دور', 'Floor annex'], penthouse_villa: ['فيلا بنتهاوس', 'Penthouse villa'],
  drivers_room: ['غرفة سائق', 'Driver\'s room'], factory: ['مصنع', 'Factory'], rest_house: ['استراحة', 'Rest house'], farm: ['مزرعة', 'Farm'],
  shared_room: ['غرفة مشتركة', 'Shared room'], shared_space_room: ['غرفة في مساحة مشتركة', 'Room in a shared space'], hotel_room: ['غرفة فندقية', 'Hotel room'],
  traditional_house: ['بيت شعبي', 'Traditional house'], duplex_apartment: ['شقة دوبلكس', 'Duplex apartment'],
  educational_complex: ['مجمع تعليمي', 'Educational complex'], car_wash: ['مغسلة سيارات', 'Car wash'], residential_complex: ['مجمع سكني', 'Residential complex'],
};

/** Every unit type the connector knows has words (a test checks it). */
export const UNIT_TYPE_KEYS: readonly string[] = UNIT_TYPES;

export const word = (words: Words, key: string | null | undefined, isAr: boolean) => (key && words[key] ? words[key]![isAr ? 0 : 1] : '');
export const options = (words: Words, isAr: boolean) => Object.entries(words).map(([value, w]) => ({ value, label: w[isAr ? 0 : 1] }));

/** The roles a paper can have on a row. */
export const PAPER_ROLES: Words = {
  title_deed: ['صورة الصك', 'Title deed scan'],
  proxy_document: ['وكالة', 'Proxy document (wakala)'],
  // Kept by the send to Ejar once Ejar registers the lease (migration 20261228300000); never attached by hand.
  ejar_contract: ['عقد إيجار الموثّق', 'Registered Ejar contract'],
};

/** Refusals these screens can meet that the shared words do not cover yet. */
const OWN_ERRORS: Words = {
  file_required: ['اختر الملف أولاً.', 'Choose the file first.'],
  stale_version: ['غيّر شخص آخر هذه البيانات قبل الحفظ. أعد فتحها ثم احفظ تعديلك.', 'Someone else changed these details before you saved. Reopen them, then save your change.'],
};

/** A refusal in the person's words: ours first, then the workspace's shared words (W4, W5). */
export function formsError(e: unknown, isAr: boolean): string {
  const raw = e instanceof Error ? e.message : String(e);
  const own = OWN_ERRORS[raw.split(':')[0]?.trim() ?? ''];
  return own ? own[isAr ? 0 : 1] : pmError(e, isAr);
}

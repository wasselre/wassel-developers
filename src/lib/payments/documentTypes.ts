/**
 * The papers a payment account can ask for, the typed details each takes, and the checks those details must pass
 * (the payment provider's documents API, read 16 Dec 2026; docs/payments-documents.md). The provider's answer
 * (required_documents) decides which papers a company needs and how many; this list only names and checks them.
 * The database checks the same rules (app_private.payment_doc_details_ok); keep the two in step.
 */
export const DOC_TYPES = [
  'commercial_registration', 'bank_iban_certificate', 'owner_id', 'owner_address', 'company_address', 'vat_certificate',
  'activity_license', 'memorandum_of_association', 'investment_license', 'freelance_certificate', 'signatory_id',
  'signatory_address', 'power_of_attorney', 'official_letter', 'other',
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export type FieldKind = 'text' | 'cr' | 'iban' | 'nationalId' | 'mobile' | 'date' | 'country' | 'digits';
export type FieldKey = 'number' | 'holder' | 'iban' | 'id' | 'date_of_birth' | 'mobile' | 'name' | 'street' | 'district'
  | 'building_number' | 'secondary_number' | 'postal_code' | 'city' | 'country' | 'expiry_date' | 'description';

export interface FieldSpec {
  key: FieldKey;
  kind: FieldKind;
  required: boolean;
  /** Personal data: masked in every read, stored only to be sent to the provider. */
  personal: boolean;
  ar: string;
  en: string;
}

const f = (key: FieldKey, kind: FieldKind, ar: string, en: string, required = true, personal = false): FieldSpec => ({ key, kind, required, personal, ar, en });

const ADDRESS = (personal: boolean): FieldSpec[] => [
  f('name', 'text', 'الاسم في العنوان', 'Name on the address', true, personal),
  f('city', 'text', 'المدينة', 'City'),
  f('district', 'text', 'الحي', 'District', true, personal),
  f('street', 'text', 'الشارع', 'Street', true, personal),
  f('building_number', 'digits', 'رقم المبنى', 'Building number', true, personal),
  f('secondary_number', 'digits', 'الرقم الإضافي', 'Additional number', true, personal),
  f('postal_code', 'digits', 'الرمز البريدي', 'Postal code', true, personal),
  f('country', 'country', 'الدولة', 'Country'),
];

const PERSON_ID: FieldSpec[] = [
  f('id', 'nationalId', 'رقم الهوية أو الإقامة', 'National ID or iqama number', true, true),
  f('date_of_birth', 'date', 'تاريخ الميلاد', 'Date of birth', true, true),
  f('mobile', 'mobile', 'الجوال المرتبط بالهوية', 'Mobile linked to the ID', true, true),
];

export interface DocSpec {
  ar: string;
  en: string;
  /** For repeated papers: «المالك» → «هوية المالك 2». */
  personAr?: string;
  personEn?: string;
  fields: FieldSpec[];
}

export const DOC_SPECS: Record<DocType, DocSpec> = {
  commercial_registration: { ar: 'السجل التجاري', en: 'Commercial registration', fields: [f('number', 'cr', 'رقم السجل أو الرقم الموحد', 'CR or unified number')] },
  bank_iban_certificate: { ar: 'شهادة الآيبان البنكي', en: 'Bank IBAN certificate', fields: [
    f('holder', 'text', 'اسم صاحب الحساب', 'Account holder name'), f('iban', 'iban', 'رقم الآيبان', 'IBAN', true, true)] },
  owner_id: { ar: 'هوية المالك', en: 'Owner ID', personAr: 'المالك', personEn: 'Owner', fields: PERSON_ID },
  owner_address: { ar: 'العنوان الوطني للمالك', en: "Owner's national address", personAr: 'المالك', personEn: 'Owner', fields: ADDRESS(true) },
  company_address: { ar: 'العنوان الوطني للشركة', en: "Company's national address", fields: ADDRESS(false) },
  vat_certificate: { ar: 'شهادة ضريبة القيمة المضافة', en: 'VAT certificate', fields: [f('number', 'text', 'الرقم الضريبي', 'VAT number')] },
  activity_license: { ar: 'رخصة النشاط', en: 'Activity licence', fields: [f('number', 'text', 'رقم الرخصة', 'Licence number')] },
  memorandum_of_association: { ar: 'عقد التأسيس', en: 'Articles of association', fields: [] },
  investment_license: { ar: 'رخصة الاستثمار', en: 'Investment licence', fields: [
    f('number', 'text', 'رقم الرخصة', 'Licence number'), f('expiry_date', 'date', 'تاريخ الانتهاء', 'Expiry date')] },
  freelance_certificate: { ar: 'وثيقة العمل الحر', en: 'Freelance certificate', fields: [
    f('number', 'text', 'رقم الوثيقة', 'Certificate number'), f('expiry_date', 'date', 'تاريخ الانتهاء', 'Expiry date')] },
  signatory_id: { ar: 'هوية المفوّض بالتوقيع', en: 'Signatory ID', personAr: 'المفوّض', personEn: 'Signatory', fields: PERSON_ID },
  signatory_address: { ar: 'العنوان الوطني للمفوّض', en: "Signatory's national address", personAr: 'المفوّض', personEn: 'Signatory', fields: ADDRESS(true) },
  power_of_attorney: { ar: 'صك الوكالة', en: 'Power of attorney', fields: [f('number', 'text', 'رقم الوكالة', 'Power of attorney number')] },
  official_letter: { ar: 'خطاب رسمي', en: 'Official letter', fields: [f('description', 'text', 'وصف الخطاب', 'What the letter is')] },
  other: { ar: 'مستند آخر', en: 'Other paper', fields: [f('description', 'text', 'وصف المستند', 'What the paper is')] },
};

export function isDocType(value: unknown): value is DocType {
  return typeof value === 'string' && (DOC_TYPES as readonly string[]).includes(value);
}

/** «هوية المالك 2» when the provider asks for more than one of the type. */
export function docTitle(type: DocType, index: number, count: number, language: 'ar' | 'en'): string {
  const spec = DOC_SPECS[type];
  const name = language === 'ar' ? spec.ar : spec.en;
  return count > 1 ? `${name} ${index}` : name;
}

const PATTERNS: Partial<Record<FieldKind, RegExp>> = {
  cr: /^[17]\d{9}$/,
  iban: /^SA\d{22}$/,
  nationalId: /^[12]\d{9}$/,
  mobile: /^05\d{8}$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  country: /^[A-Z]{2}$/,
  digits: /^\d{1,10}$/,
};

/** Arabic-Indic digits and spaces typed by people are made plain before checking (B6.1). */
export function cleanValue(kind: FieldKind, raw: string): string {
  const latin = raw.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).trim();
  if (kind === 'iban') return latin.replace(/\s+/g, '').toUpperCase();
  if (kind === 'country') return latin.toUpperCase();
  if (kind === 'text') return latin.replace(/\s+/g, ' ');
  return latin.replace(/\s+/g, '');
}

export type FieldProblem = 'required' | 'format';

/**
 * The problems of the typed details, by field. `saved` names the fields already saved (masked), which may be left
 * empty to keep them. Fields outside the type's list are a problem too.
 */
export function detailsProblems(type: DocType, details: Record<string, string>, saved: ReadonlySet<string> = new Set()): Partial<Record<string, FieldProblem>> {
  const spec = DOC_SPECS[type];
  const out: Partial<Record<string, FieldProblem>> = {};
  for (const key of Object.keys(details)) if (!spec.fields.some((field) => field.key === key)) out[key] = 'format';
  for (const field of spec.fields) {
    const value = cleanValue(field.kind, details[field.key] ?? '');
    if (!value) {
      if (field.required && !saved.has(field.key)) out[field.key] = 'required';
      continue;
    }
    const pattern = PATTERNS[field.kind];
    if (value.length > 255 || (pattern && !pattern.test(value))) out[field.key] = 'format';
  }
  return out;
}

/** The typed details, cleaned, without empty fields (an empty field keeps the saved value). */
export function cleanDetails(type: DocType, details: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of DOC_SPECS[type].fields) {
    const value = cleanValue(field.kind, details[field.key] ?? '');
    if (value) out[field.key] = value;
  }
  return out;
}

/** A field's problem in plain words (W4: what is wrong and how to fix it). */
export function problemWords(field: FieldSpec, problem: FieldProblem, language: 'ar' | 'en'): string {
  const name = language === 'ar' ? field.ar : field.en;
  if (problem === 'required') return language === 'ar' ? `اكتب ${name}.` : `Type the ${name.toLowerCase()}.`;
  const formats: Record<FieldKind, [string, string]> = {
    cr: ['10 أرقام تبدأ بـ 1 للسجل أو 7 للرقم الموحد.', '10 digits starting with 1 (CR) or 7 (unified number).'],
    iban: ['SA ثم 22 رقماً، كما في شهادة البنك.', 'SA then 22 digits, as on the bank certificate.'],
    nationalId: ['10 أرقام تبدأ بـ 1 للهوية أو 2 للإقامة.', '10 digits starting with 1 (ID) or 2 (iqama).'],
    mobile: ['جوال سعودي من 10 أرقام يبدأ بـ 05.', 'A 10-digit Saudi mobile starting with 05.'],
    date: ['اختر التاريخ.', 'Choose the date.'],
    country: ['رمز الدولة من حرفين، مثل SA.', 'The two-letter country code, such as SA.'],
    digits: ['أرقام فقط.', 'Digits only.'],
    text: ['أقصر من 255 حرفاً.', 'Shorter than 255 characters.'],
  };
  return `${name}: ${formats[field.kind][language === 'ar' ? 0 : 1]}`;
}

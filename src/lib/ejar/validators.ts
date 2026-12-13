/**
 * Checks we can run before calling Ejar, so a person sees a clear message on our screen
 * instead of a refusal from Ejar. Rules come from the UAT documents; each says where.
 * A rule marked "inferred" is our reading of an unclear document and is a warning only.
 */
import type { CreateContractInput, FinancialInformationInput, RentalCapUnit, TermAnswerInput, UnitType } from './types';
import { MANDATORY_TERM_TEMPLATE_IDS, UNIT_TYPES, UNIT_TYPES_NEEDING_ROOMS } from './types';

export interface Problem {
  field: string;
  /** `error` blocks sending; `warning` is shown but does not block. */
  level: 'error' | 'warning';
  en: string;
  ar: string;
}

const err = (field: string, en: string, ar: string): Problem => ({ field, level: 'error', en, ar });
const warn = (field: string, en: string, ar: string): Problem => ({ field, level: 'warning', en, ar });

export const isDigits = (value: string | null | undefined, length: number) => typeof value === 'string' && new RegExp(`^\\d{${length}}$`).test(value);

/** Saudi National Address on a property (UAT-27 PostProperty). */
export function checkNationalAddress(a: { building_number?: string; postal_code?: string; additional_number?: string; property_number?: string }): Problem[] {
  const out: Problem[] = [];
  if (!isDigits(a.building_number, 4)) out.push(err('building_number', 'Building number must be exactly 4 digits.', 'رقم المبنى يجب أن يكون 4 أرقام.'));
  if (!isDigits(a.postal_code, 5)) out.push(err('postal_code', 'Postal code must be exactly 5 digits.', 'الرمز البريدي يجب أن يكون 5 أرقام.'));
  if (!isDigits(a.additional_number, 4)) out.push(err('additional_number', 'Additional number must be exactly 4 digits.', 'الرقم الإضافي يجب أن يكون 4 أرقام.'));
  if (a.property_number !== undefined && !isDigits(a.property_number, 4)) out.push(err('property_number', 'Property number must be exactly 4 digits.', 'رقم العقار يجب أن يكون 4 أرقام.'));
  return out;
}

/** A unit (UAT-31 PostUnit). */
export function checkUnit(u: { unit_type?: string; rooms?: number | null }): Problem[] {
  const out: Problem[] = [];
  if (!u.unit_type || !(UNIT_TYPES as readonly string[]).includes(u.unit_type)) {
    out.push(err('unit_type', 'Choose one of Ejar\'s unit types.', 'اختر نوع وحدة من أنواع إيجار.'));
  } else if (UNIT_TYPES_NEEDING_ROOMS.includes(u.unit_type as UnitType) && !(typeof u.rooms === 'number' && u.rooms > 0)) {
    out.push(err('rooms', 'Ejar needs the number of rooms for this unit type.', 'إيجار يتطلب عدد الغرف لهذا النوع من الوحدات.'));
  }
  return out;
}

/** IBAN: `SA` + 22 digits, and the account holder name (UAT-24: alias_name is mandatory). */
export function checkIban(i: { iban_number?: string; alias_name?: string }): Problem[] {
  const out: Problem[] = [];
  if (!i.iban_number || !/^SA\d{22}$/.test(i.iban_number.replace(/\s+/g, ''))) out.push(err('iban_number', 'IBAN must be SA followed by 22 digits.', 'الآيبان يجب أن يبدأ بـ SA ويتبعه 22 رقماً.'));
  if (!i.alias_name || !i.alias_name.trim()) out.push(err('alias_name', 'Enter the bank account holder name.', 'أدخل اسم صاحب الحساب البنكي.'));
  return out;
}

/** Contract dates (UAT-10): Gregorian YYYY-MM-DD, start in the future, end after start. */
export function checkContractDates(c: CreateContractInput, today: string): Problem[] {
  const out: Problem[] = [];
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(c.contract_start_date) || !isRealDate(c.contract_start_date)) out.push(err('contract_start_date', 'Start date must be a real date (YYYY-MM-DD).', 'تاريخ البداية غير صحيح.'));
  if (!iso.test(c.contract_end_date) || !isRealDate(c.contract_end_date)) out.push(err('contract_end_date', 'End date must be a real date (YYYY-MM-DD).', 'تاريخ النهاية غير صحيح.'));
  if (out.length) return out;
  if (c.contract_start_date <= today) out.push(err('contract_start_date', 'Ejar does not accept a start date today or in the past.', 'إيجار لا يقبل تاريخ بداية اليوم أو في الماضي.'));
  if (c.contract_end_date <= c.contract_start_date) out.push(err('contract_end_date', 'End date must be after the start date.', 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية.'));
  return out;
}

function isRealDate(value: string): boolean {
  const d = new Date(`${value}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Financial information (UAT-14).
 * The 2.5% cap: Ejar returns `max_brokerage_fee_percentage: "2.5"` but does not say 2.5% of what.
 * We check against the total rent as a warning only (inferred) until NHC confirms.
 */
export function checkFinancial(f: FinancialInformationInput, totalRent?: number, maxPercent = 2.5): Problem[] {
  const out: Problem[] = [];
  const amount = (m?: { amount: number | string }) => (m ? Number(m.amount) : NaN);
  if (f.security_deposit_required && !(amount(f.security_deposit) > 0)) out.push(err('security_deposit', 'Enter the security deposit amount.', 'أدخل مبلغ التأمين.'));
  if (f.late_fees_charged_required && !(amount(f.late_fees_charged) > 0)) out.push(err('late_fees_charged', 'Enter the late fee amount.', 'أدخل مبلغ غرامة التأخير.'));
  if (f.brokerage_fee_required) {
    if (!(amount(f.brokerage_fee) > 0)) out.push(err('brokerage_fee', 'Enter the brokerage fee amount.', 'أدخل مبلغ عمولة الوساطة.'));
    if (!f.brokerage_fee_paid_by) out.push(err('brokerage_fee_paid_by', 'Choose who pays the brokerage fee.', 'اختر من يدفع عمولة الوساطة.'));
    if (!f.brokerage_fee_due_date) out.push(err('brokerage_fee_due_date', 'Enter the brokerage fee due date.', 'أدخل تاريخ استحقاق عمولة الوساطة.'));
    if (totalRent && amount(f.brokerage_fee) > (totalRent * maxPercent) / 100) {
      out.push(warn('brokerage_fee', `Brokerage fee is above ${maxPercent}% of the total rent; Ejar may refuse it.`, `عمولة الوساطة أعلى من ${maxPercent}% من إجمالي الإيجار، وقد يرفضها إيجار.`));
    }
  }
  if (!f.iban_id && !f.iban_number) out.push(err('iban', 'Choose the IBAN that receives the rent.', 'اختر الآيبان الذي يستلم الإيجار.'));
  return out;
}

/** Rent per unit against Ejar's cap (UAT-14 GetContractUnitRentalCap: cap 0 means no cap). */
export function checkUnitRent(cap: RentalCapUnit, rent: number): Problem[] {
  if (!(rent > 0)) return [err('unit_rent', 'Enter the unit rent.', 'أدخل إيجار الوحدة.')];
  if (cap.rentalCap > 0 && rent > cap.rentalCap) {
    return [err('unit_rent', `Rent is above Ejar's limit for this unit (SAR\u00a0${cap.rentalCap}).`, `الإيجار أعلى من الحد المسموح في إيجار لهذه الوحدة (${cap.rentalCap}\u00a0ر.س\u061c).`)];
  }
  return [];
}

/** A unit service must appear in the unit's service caps (absent means not allowed). */
export function checkServiceAllowed(cap: RentalCapUnit, serviceType: string, fixedAmount?: number): Problem[] {
  const entry = cap.serviceCaps.find(s => s.serviceType === serviceType);
  if (!entry) return [err('utility_service_type', 'Ejar does not allow this service for this unit.', 'إيجار لا يسمح بهذه الخدمة لهذه الوحدة.')];
  if (entry.cap > 0 && fixedAmount !== undefined && fixedAmount > entry.cap) {
    return [err('to_be_paid_at', `Service fee is above Ejar's limit (SAR\u00a0${entry.cap}).`, `رسوم الخدمة أعلى من الحد المسموح (${entry.cap}\u00a0ر.س\u061c).`)];
  }
  return [];
}

/** SEC account: 11 digits without a leading 0, or 12 with it. Marafiq: 8 digits (UAT-14). */
export function checkServiceAccount(provider: 'sec' | 'marafiq', accountNo: string): Problem[] {
  const ok = provider === 'marafiq' ? /^\d{8}$/.test(accountNo) : /^[1-9]\d{10}$/.test(accountNo) || /^0\d{11}$/.test(accountNo);
  return ok ? [] : [err('account_no', 'The utility account number is not in the format Ejar expects.', 'رقم حساب الخدمة ليس بالصيغة التي يطلبها إيجار.')];
}

/** Mandatory term templates (25, 26, 35, 37, 42) must be enabled and answered (UAT-15; enforcement inferred). */
export function checkTerms(answers: TermAnswerInput[]): Problem[] {
  const out: Problem[] = [];
  for (const id of MANDATORY_TERM_TEMPLATE_IDS) {
    const a = answers.find(x => x.term_template_id === id);
    if (!a || !a.enabled) out.push(err(`term_${id}`, `Term ${id} is mandatory in Ejar.`, `البند ${id} إلزامي في إيجار.`));
  }
  return out;
}

export const blocking = (problems: Problem[]) => problems.some(p => p.level === 'error');

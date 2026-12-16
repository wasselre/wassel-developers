/**
 * The payment provider's 48 review reason codes (its rejection-reasons list, read 16 Dec 2026), each in plain Arabic and
 * English and tied to the paper it is about, or to the company's public page (website reasons are not papers). The
 * screen shows these words and never a code (W5). A code not on this list gets one general line.
 */
import type { DocType } from './documentTypes';

export type ReasonTarget = DocType | 'public_page';
export interface ReasonWords { target: ReasonTarget; ar: string; en: string }

const r = (target: ReasonTarget, ar: string, en: string): ReasonWords => ({ target, ar, en });

export const REASONS: Record<string, ReasonWords> = {
  commercial_registration_missing: r('commercial_registration', 'لم يصل ملف السجل التجاري. ارفعه.', 'The commercial registration file did not arrive. Upload it.'),
  commercial_registration_unclear: r('commercial_registration', 'صورة السجل التجاري غير واضحة. ارفع نسخة أوضح.', 'The commercial registration copy is not clear. Upload a clearer one.'),
  commercial_registration_expired: r('commercial_registration', 'السجل التجاري منتهي. ارفع السجل بعد تجديده.', 'The commercial registration has expired. Upload it once renewed.'),
  commercial_contract_missing: r('memorandum_of_association', 'لم يصل عقد التأسيس. ارفعه.', 'The articles of association did not arrive. Upload them.'),
  commercial_contract_unclear: r('memorandum_of_association', 'صورة عقد التأسيس غير واضحة. ارفع نسخة أوضح.', 'The articles of association copy is not clear. Upload a clearer one.'),
  commercial_contract_expired: r('memorandum_of_association', 'عقد التأسيس منتهي. ارفع النسخة السارية.', 'The articles of association have expired. Upload the current version.'),
  freelance_certificate_missing: r('freelance_certificate', 'لم تصل وثيقة العمل الحر. ارفعها.', 'The freelance certificate did not arrive. Upload it.'),
  freelance_certificate_unclear: r('freelance_certificate', 'صورة وثيقة العمل الحر غير واضحة. ارفع نسخة أوضح.', 'The freelance certificate copy is not clear. Upload a clearer one.'),
  freelance_certificate_expired: r('freelance_certificate', 'وثيقة العمل الحر منتهية. ارفعها بعد تجديدها.', 'The freelance certificate has expired. Upload it once renewed.'),
  bank_account_not_matching: r('bank_iban_certificate', 'اسم صاحب الحساب في الشهادة لا يطابق اسم السجل التجاري. ارفع شهادة حساب باسم الشركة.', "The account holder's name on the certificate does not match the commercial registration. Upload a certificate for an account in the company's name."),
  bank_account_invalid: r('bank_iban_certificate', 'رقم الآيبان غير صحيح. راجع الرقم وارفع الشهادة من جديد.', 'The IBAN is not valid. Check the number and upload the certificate again.'),
  bank_account_missing: r('bank_iban_certificate', 'لم تصل بيانات الحساب البنكي. ارفع شهادة الآيبان.', 'The bank account details did not arrive. Upload the IBAN certificate.'),
  power_of_attorney_doc_missing: r('power_of_attorney', 'لم يصل صك الوكالة. ارفعه.', 'The power of attorney did not arrive. Upload it.'),
  power_of_attorney_doc_unclear: r('power_of_attorney', 'صورة صك الوكالة غير واضحة. ارفع نسخة أوضح.', 'The power of attorney copy is not clear. Upload a clearer one.'),
  power_of_attorney_doc_invalid: r('power_of_attorney', 'صك الوكالة غير صالح. ارفع صكاً سارياً من وزارة العدل.', 'The power of attorney is not valid. Upload a current one from the Ministry of Justice.'),
  power_of_attorney_id_missing: r('signatory_id', 'لم تصل هوية الوكيل. ارفعها.', "The attorney's ID did not arrive. Upload it."),
  power_of_attorney_id_unclear: r('signatory_id', 'صورة هوية الوكيل غير واضحة. ارفع نسخة أوضح.', "The attorney's ID copy is not clear. Upload a clearer one."),
  power_of_attorney_id_invalid: r('signatory_id', 'هوية الوكيل غير صالحة. راجع الرقم وارفع هوية سارية.', "The attorney's ID is not valid. Check the number and upload a current ID."),
  vat_certificate_missing: r('vat_certificate', 'لم تصل شهادة ضريبة القيمة المضافة. ارفعها.', 'The VAT certificate did not arrive. Upload it.'),
  vat_certificate_unclear: r('vat_certificate', 'صورة شهادة الضريبة غير واضحة. ارفع نسخة أوضح.', 'The VAT certificate copy is not clear. Upload a clearer one.'),
  vat_certificate_invalid: r('vat_certificate', 'شهادة الضريبة غير صالحة. ارفع الشهادة السارية.', 'The VAT certificate is not valid. Upload the current one.'),
  vat_certificate_not_matching: r('vat_certificate', 'شهادة الضريبة لا تطابق اسم الشركة في السجل التجاري. ارفع شهادة الشركة نفسها.', "The VAT certificate does not match the company in the commercial registration. Upload the company's own certificate."),
  authorized_signatory_id_missing: r('signatory_id', 'لم تصل هوية المفوّض بالتوقيع. ارفعها.', "The signatory's ID did not arrive. Upload it."),
  authorized_signatory_id_unclear: r('signatory_id', 'صورة هوية المفوّض بالتوقيع غير واضحة. ارفع نسخة أوضح.', "The signatory's ID copy is not clear. Upload a clearer one."),
  authorized_signatory_id_invalid: r('signatory_id', 'هوية المفوّض بالتوقيع غير صالحة. راجع الرقم وارفع هوية سارية.', "The signatory's ID is not valid. Check the number and upload a current ID."),
  authorized_signatory_id_not_matching: r('signatory_id', 'هوية المفوّض لا تطابق بيانات الشركة. ارفع هوية الشخص المفوّض فعلاً.', "The signatory's ID does not match the company. Upload the ID of the person actually authorised."),
  owner_id_missing: r('owner_id', 'لم تصل هوية أحد الملاك. ارفعها.', "One of the owners' IDs did not arrive. Upload it."),
  owner_id_unclear: r('owner_id', 'صورة هوية أحد الملاك غير واضحة. ارفع نسخة أوضح.', "The copy of one of the owners' IDs is not clear. Upload a clearer one."),
  owner_id_invalid: r('owner_id', 'هوية أحد الملاك غير صالحة. راجع الرقم وارفع هوية سارية.', "One of the owners' IDs is not valid. Check the number and upload a current ID."),
  owner_id_not_matching: r('owner_id', 'هوية أحد الملاك لا تطابق ملاك الشركة في السجل التجاري. ارفع هوية المالك المسجّل.', "One of the owners' IDs does not match the owners in the commercial registration. Upload the registered owner's ID."),
  memorandum_of_association_missing: r('memorandum_of_association', 'لم يصل عقد التأسيس. ارفعه.', 'The articles of association did not arrive. Upload them.'),
  memorandum_of_association_unclear: r('memorandum_of_association', 'صورة عقد التأسيس غير واضحة. ارفع نسخة أوضح.', 'The articles of association copy is not clear. Upload a clearer one.'),
  memorandum_of_association_invalid: r('memorandum_of_association', 'عقد التأسيس غير صالح. ارفع النسخة المعتمدة.', 'The articles of association are not valid. Upload the approved version.'),
  memorandum_of_association_not_matching: r('memorandum_of_association', 'عقد التأسيس لا يطابق الشركة في السجل التجاري. ارفع عقد الشركة نفسها.', "The articles of association do not match the company in the commercial registration. Upload the company's own."),
  activity_license_missing: r('activity_license', 'لم تصل رخصة النشاط. ارفعها.', 'The activity licence did not arrive. Upload it.'),
  activity_license_unclear: r('activity_license', 'صورة رخصة النشاط غير واضحة. ارفع نسخة أوضح.', 'The activity licence copy is not clear. Upload a clearer one.'),
  activity_license_invalid: r('activity_license', 'رخصة النشاط غير صالحة. ارفع الرخصة السارية.', 'The activity licence is not valid. Upload the current one.'),
  activity_license_not_matching: r('activity_license', 'رخصة النشاط لا تطابق الشركة في السجل التجاري. ارفع رخصة الشركة نفسها.', "The activity licence does not match the company in the commercial registration. Upload the company's own."),
  app_activity_not_matching_cr: r('public_page', 'نشاط الصفحة العامة لا يطابق نشاط السجل التجاري.', "The public page's activity does not match the commercial registration."),
  app_missing_product_prices: r('public_page', 'الصفحة العامة لا تعرض أسعار الوحدات أو الخدمات.', 'The public page does not show the prices of units or services.'),
  app_missing_product_description: r('public_page', 'الصفحة العامة لا تعرض وصف الوحدات أو الخدمات.', 'The public page does not describe the units or services.'),
  app_missing_contact_section: r('public_page', 'الصفحة العامة ليس فيها بيانات التواصل.', 'The public page has no contact details.'),
  app_missing_arabic_version: r('public_page', 'الصفحة العامة ليس لها نسخة عربية.', 'The public page has no Arabic version.'),
  app_missing_refund_policy: r('public_page', 'الصفحة العامة ليس فيها سياسة استرداد المبالغ.', 'The public page has no refund policy.'),
  app_missing_return_policy: r('public_page', 'الصفحة العامة ليس فيها سياسة الإرجاع.', 'The public page has no return policy.'),
  app_missing_terms_of_use: r('public_page', 'الصفحة العامة ليس فيها شروط الاستخدام.', 'The public page has no terms of use.'),
  app_not_working: r('public_page', 'الصفحة العامة لا تفتح.', 'The public page does not open.'),
  app_under_development: r('public_page', 'الصفحة العامة ما زالت قيد الإنشاء.', 'The public page is still being built.'),
};

/** For a code that is not on the list: never the code itself. */
export const UNKNOWN_REASON: Omit<ReasonWords, 'target'> = {
  ar: 'طلب مزود الدفع تعديلاً لم نتعرف عليه. تواصل مع وصل لنوضّحه لك.',
  en: 'The payment provider asked for a change we could not name. Contact Wassel and we will explain it.',
};

export function reasonWords(code: string, language: 'ar' | 'en'): string {
  const known = REASONS[code];
  return known ? known[language] : UNKNOWN_REASON[language];
}

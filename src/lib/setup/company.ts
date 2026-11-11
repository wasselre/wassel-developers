export type SetupCompanyField = 'display_name_ar' | 'display_name_en' | 'legal_name_ar' | 'legal_name_en' | 'commercial_registration' | 'vat_number' | 'address_ar' | 'address_en' | 'support_email' | 'website' | 'support_phone' | 'primary_color';
export interface SetupCompanyProblem { field?: SetupCompanyField; message: string; conflict?: boolean; connection?: boolean }

export function setupCompanyProblem(cause: unknown, isAr: boolean): SetupCompanyProblem {
  const reason = cause instanceof Error ? cause.message : String(cause);
  const t = (ar: string, en: string) => isAr ? ar : en;
  const known: Array<[RegExp, SetupCompanyField | undefined, string, string]> = [
    [/company name|a name is needed/i, 'display_name_ar', 'أدخل اسم الشركة التجاري أو النظامي بالعربية أو الإنجليزية.', 'Enter the company display or legal name in Arabic or English.'],
    [/valid support email/i, 'support_email', 'أدخل بريد دعم صحيحاً، مثل name@example.com.', 'Enter a valid support email, such as name@example.com.'],
    [/valid website/i, 'website', 'أدخل عنوان موقع صحيحاً، مثل https://example.com.', 'Enter a valid website address, such as https://example.com.'],
    [/valid support phone/i, 'support_phone', 'أدخل هاتف دعم صحيحاً بالأرقام الإنجليزية.', 'Enter a valid support phone number using Western digits.'],
    [/brand colour|brand color/i, 'primary_color', 'أدخل لوناً بست خانات، مثل #6B4226.', 'Enter a six-digit colour, such as #6B4226.'],
    [/15-digit VAT/i, 'vat_number', 'أدخل 15 رقماً بالأرقام الإنجليزية، يبدأ الرقم وينتهي بـ 3.', 'Enter 15 Western digits, starting and ending with 3.'],
    [/10-digit commercial registration/i, 'commercial_registration', 'أدخل السجل التجاري الجديد في 10 أرقام إنجليزية، أو اتركه دون تغيير.', 'Enter the new commercial registration as 10 Western digits, or leave it unchanged.'],
    [/buyer:|Invoice details/i, 'display_name_ar', 'راجع اسم الشركة والعنوان وبيانات الفاتورة ثم احفظ مرة أخرى.', 'Review the company name, address and invoice details before saving again.'],
  ];
  if (/changed by someone else|AI billing settings are missing/i.test(reason)) {
    return { conflict: true, message: t('غيّر شخص آخر هذه البيانات. أعد تحميلها قبل الحفظ.', 'Someone else changed these details. Reload them before saving.') };
  }
  const match = known.find(([pattern]) => pattern.test(reason));
  if (match) return { field: match[1], message: t(match[2], match[3]) };
  if (/failed to fetch|network|connection|offline|timed? ?out/i.test(reason)) {
    return { connection: true, message: t('تعذر الاتصال. بياناتك ما زالت هنا؛ أعد المحاولة عندما يعود الاتصال.', 'The connection failed. Your entries are still here; retry when the connection returns.') };
  }
  return { message: t('لم تُحفظ البيانات. راجع الحقول أو اطلب من مدير النظام مراجعة الصلاحيات؛ بياناتك ما زالت هنا.', 'The details were not saved. Review the fields or ask an administrator to check access; your entries are still here.') };
}

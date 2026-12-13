/**
 * Refusals from the reservation and deal functions (migrations 20261103300000-300500, and the
 * earlier messages people meet most) in the person's language. A new refusal starts with a stable
 * code ("unit_taken: …"); the English text after it is the database's own. A message this does not
 * know is shown as it came, so a refusal is never hidden or reworded into something it is not.
 */
import { commerceError } from '@/lib/commerce/errors';

const ARABIC: Record<string, string> = {
  // Reasons (Nuzul audit D02)
  'Write why the reservation is cancelled': 'اكتب سبب إلغاء الحجز.',
  'Write why the link is withdrawn': 'اكتب سبب سحب الرابط.',
  'Write why the price is below the list price': 'اكتب سبب السعر الأقل من سعر القائمة.',
  'Write why the discount is approved': 'اكتب سبب اعتماد الخصم.',
  'Write why the request is declined': 'اكتب سبب رفض الطلب.',
  // Evidence (D03)
  'Write the deed or sale contract number, or attach the transfer document': 'اكتب رقم الصك أو عقد البيع، أو أرفق مستند الإفراغ.',
  "Write the bank's name": 'اكتب اسم البنك.',
  "Write the bank's approval or contract reference, or attach the bank's letter": 'اكتب مرجع موافقة البنك أو العقد، أو أرفق خطاب البنك.',
  'Upload the transfer document to this deal first': 'ارفع مستند الإفراغ على هذه الصفقة أولاً.',
  "Upload the bank's letter to this deal first": 'ارفع خطاب البنك على هذه الصفقة أولاً.',
  "Only a confirmed reservation with the title transfer's evidence can be sold": 'لا يُسجَّل البيع إلا لحجز مؤكد مع ما يثبت الإفراغ.',
  // Requests from the website
  'This reservation request is for another client, or was already started or declined': 'طلب الحجز هذا لعميل آخر، أو بدأ أو رُفض من قبل.',
  'This request was already started or declined': 'بدأ هذا الطلب أو رُفض من قبل.',
  'This request is not available': 'هذا الطلب غير متاح.',
  'Another reservation holds this unit, so this request cannot be sent to the client': 'وحدة هذا الطلب محجوزة بحجز آخر، فلا يُرسل للعميل.',
  // Earlier messages of the deal steps
  'The reservation hold has ended; a sales manager extends it first': 'انتهت مدة الحجز؛ يمدّدها مدير المبيعات أولاً.',
  'Choose the payment method first': 'اختر طريقة الدفع أولاً.',
  'Finish the bank financing first (financing completed)': 'أكمل التمويل البنكي أولاً.',
  'A confirmed reservation is required to record the sale': 'يلزم حجز مؤكد لتسجيل البيع.',
  'The ownership transfer is already done': 'الإفراغ مسجّل من قبل.',
  'Confirm the reservation first': 'أكّد الحجز أولاً.',
};

export function dealError(e: unknown, isAr: boolean): string {
  const raw = e instanceof Error ? e.message : String(e);
  const at = raw.indexOf(':');
  const code = at > 0 ? raw.slice(0, at).trim() : '';
  const text = /^[a-z_]+$/.test(code) ? raw.slice(at + 1).trim() : raw;
  if (code === 'unit_taken' && /This unit is already/.test(text)) {
    // One clear conflict (Nuzul audit I02): which reservation holds the unit.
    const number = text.match(/\(reservation ([^)]+)\)/)?.[1];
    const sold = /already sold/.test(text);
    return isAr
      ? `هذه الوحدة ${sold ? 'مباعة' : 'محجوزة'} لعميل آخر${number ? ` (الحجز ${number})` : ''}. لا يمكن تأكيد هذا الطلب: ألغه، أو احجز للعميل وحدة أخرى.`
      : text;
  }
  if (!isAr) return text;
  return ARABIC[text.replace(/\.$/, '')] ?? raw;
}

/**
 * A refusal in the windows about a deal's money (docs/sales/deal-money.md), in words for the person: the coded ones, the
 * reservation's older sentences, and for anything else a plain sentence. The server's own text is never shown.
 */
export function dealMoneyError(e: unknown, isAr: boolean): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const coded = commerceError(e, isAr);
  if (coded !== raw) return coded;
  if (dealError(e, true) !== raw) return dealError(e, isAr);
  if (/42501|permission denied|row-level security|\b403\b/i.test(raw)) return isAr ? 'ليست لديك صلاحية إكمال هذا الإجراء.' : 'You do not have permission to complete this action.';
  console.error('An unworded refusal about a deal’s money', raw);
  return isAr ? 'لم يكتمل الإجراء، ولم يُحفظ شيء. حاول مرة أخرى.' : 'The action did not finish, and nothing was saved. Try again.';
}

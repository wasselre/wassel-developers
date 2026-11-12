import { LineOrderRequestError } from './client';

type Text = { en: string; ar: string };

/**
 * What a person reads when a line-order action fails: what happened, what is safe, what to do.
 * Keyed by the stable code the server returns; never the server's own message.
 */
const BY_CODE: Record<string, Text> = {
  invalid_phone: {
    en: 'Enter the number with its country code, for example +966 50 000 1234. Nothing was ordered.',
    ar: 'أدخل الرقم مع رمز الدولة، مثل +966 50 000 1234. لم يُطلب شيء.',
  },
  duplicate_open_order: {
    en: 'This number already has a line or an open order. Open that order below instead of ordering again.',
    ar: 'لهذا الرقم خط أو طلب مفتوح. افتح ذلك الطلب في الأسفل بدل طلبه مرة أخرى.',
  },
  module_off: {
    en: 'WhatsApp lines are not part of your company’s plan yet. Ask Wassel to add them. Nothing was ordered.',
    ar: 'خطوط واتساب ليست ضمن باقة شركتك بعد. اطلب من وصل إضافتها. لم يُطلب شيء.',
  },
  ordering_off: {
    en: 'Ordering lines is not switched on for your company yet. Ask Wassel to switch it on. Nothing was ordered.',
    ar: 'طلب الخطوط غير مفعّل لشركتك بعد. اطلب من وصل تفعيله. لم يُطلب شيء.',
  },
  forbidden: {
    en: 'You do not have permission for this. Ask your company’s technical admin.',
    ar: 'ليست لديك صلاحية لهذا الإجراء. اسأل المسؤول التقني في شركتك.',
  },
  risk_notice_required: {
    en: 'Read the risk notice and tick the box first. Nothing was ordered.',
    ar: 'اقرأ تنبيه المخاطر وضع علامة الموافقة أولاً. لم يُطلب شيء.',
  },
  invalid_kind: {
    en: 'Official lines are connected through the official sign-up, not ordered here.',
    ar: 'يُربط الخط الرسمي عبر التسجيل الرسمي، ولا يُطلب من هنا.',
  },
  invalid_order: {
    en: 'Some order details are missing. Check the number and try again.',
    ar: 'بعض بيانات الطلب ناقصة. تحقق من الرقم وحاول مرة أخرى.',
  },
  not_found: {
    en: 'This order is no longer available. Refresh the page.',
    ar: 'لم يعد هذا الطلب متاحاً. حدّث الصفحة.',
  },
  order_conflict: {
    en: 'The order changed while you were working on it. Its current state is shown; try again if it still applies.',
    ar: 'تغيّر الطلب أثناء عملك عليه. تظهر حالته الحالية؛ حاول مرة أخرى إن كان ذلك ما زال مطلوباً.',
  },
  assisted_setup: {
    en: 'A Wassel person will call you for the code. Never share it with anyone else.',
    ar: 'سيتصل بك أحد أعضاء وصل لأخذ الرمز. لا تشاركه مع أي شخص آخر.',
  },
  session: {
    en: 'Your sign-in has ended. Sign in again, then retry.',
    ar: 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى ثم أعد المحاولة.',
  },
};

const WALLET: Record<string, Text> = {
  insufficient_funds: {
    en: 'The wallet balance is too low for this line. Top up the wallet, then order again. Nothing was charged.',
    ar: 'رصيد المحفظة لا يكفي لهذا الخط. اشحن المحفظة ثم اطلب مرة أخرى. لم يُخصم شيء.',
  },
  wallet_refused: {
    en: 'The wallet could not take this order. Nothing was charged. Check the wallet page, or ask Wassel.',
    ar: 'تعذّر على المحفظة قبول هذا الطلب. لم يُخصم شيء. راجع صفحة المحفظة أو اسأل وصل.',
  },
};

const FALLBACK: Text = {
  en: 'The request did not go through. Nothing changed. Try again in a moment.',
  ar: 'لم يكتمل الطلب ولم يتغيّر شيء. حاول مرة أخرى بعد قليل.',
};

export function lineOrderErrorText(cause: unknown, ar: boolean): string {
  const pick = (text: Text) => text[ar ? 'ar' : 'en'];
  if (!(cause instanceof LineOrderRequestError) || !cause.code) return pick(FALLBACK);
  if (cause.code === 'wallet_refused') return pick(WALLET[cause.reason ?? ''] ?? WALLET.wallet_refused!);
  return pick(BY_CODE[cause.code] ?? FALLBACK);
}

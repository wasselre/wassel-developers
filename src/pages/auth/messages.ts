import { MIN_PASSWORD_LENGTH } from '@/lib/auth';

/** Auth failures are instructions for the person, never an unfiltered provider response. */
export function authFailureMessage(message: string, isAr: boolean): string {
  const raw = message.toLowerCase();
  if (/invalid.*(login|credentials)|email or password/.test(raw)) return isAr ? 'البريد أو كلمة المرور غير صحيحة. راجعهما ثم حاول مرة أخرى.' : 'The email or password is incorrect. Check both and try again.';
  if (/email.*confirm|confirm your email/.test(raw)) return isAr ? 'أكّد بريدك الإلكتروني ثم سجّل الدخول.' : 'Confirm your email, then sign in.';
  if (/rate|too many/.test(raw)) return isAr ? 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.' : 'Too many attempts. Wait a minute, then try again.';
  if (/no account|user not found/.test(raw)) return isAr ? 'لا يوجد حساب بهذا البريد. راجعه أو تواصل مع مدير النظام.' : 'No account was found for that email. Check it or contact your administrator.';
  if (/password.*(short|least)|short.*password/.test(raw)) return isAr ? `استخدم كلمة مرور من ${MIN_PASSWORD_LENGTH} أحرف على الأقل.` : `Use a password with at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (/password.*(weak|leak|breach|compromis|different|same)/.test(raw)) return isAr ? 'اختر كلمة مرور قوية وجديدة لم تستخدمها في حساب آخر.' : 'Choose a strong, new password that you have not used on another account.';
  if (/code.*(invalid|expir)|invalid.*code|verification failed/.test(raw)) return isAr ? 'الرمز غير صحيح أو انتهت صلاحيته. أدخل الرمز الحالي من تطبيق المصادقة.' : 'The code is incorrect or has expired. Enter the current code from your authenticator app.';
  if (/not configured|unavailable/.test(raw)) return isAr ? 'خدمة تسجيل الدخول غير متاحة. تواصل مع مدير النظام.' : 'Sign-in is unavailable. Contact your administrator.';
  return isAr ? 'لم يكتمل الطلب. ما أدخلته ما زال هنا؛ أعد المحاولة.' : 'The request did not complete. Your entry is still here; try again.';
}

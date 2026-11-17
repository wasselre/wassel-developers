import { formatDate } from '@/components/ui/standard/dates';
import { GoogleRequestError } from '@/lib/googleAds/client';
import { googleAdsErrorText } from '@/lib/googleAds/errors';
import { LinkedinRequestError } from './client';

type Pair = [string, string];

// Plain Arabic and English; no internal codes are shown. Codes shared with Google fall back to its wording.
const REFUSALS: Record<string, Pair> = {
  linkedin_campaigns_disabled: ['حملات لينكدإن غير مفعّلة لهذه الشركة بعد.', 'LinkedIn campaigns are not switched on for this company yet.'],
  billing_admin_guide_disabled: ['خطوات مسؤول الفوترة في لينكدإن غير مفعّلة بعد.', 'The LinkedIn billing-admin steps are not switched on yet.'],
  billing_admin_not_configured: ['بيانات عضو وصل في لينكدإن غير مكتملة. تواصل مع وصل.', 'Wassel’s LinkedIn member settings are incomplete. Contact Wassel.'],
  billing_admin_unavailable: ['تعذر حفظ نتيجة التحقق. أعد المحاولة.', 'The check result could not be saved. Try again.'],
  account_not_connected: ['اختر حساب إعلانات لينكدإن متصلاً من الحسابات المتصلة.', 'Choose a connected LinkedIn ad account in Connections.'],
  reconnect_for_ads: ['أعد ربط لينكدإن ووافق على صلاحيات الإعلانات. الربط الحالي يخص الصفحة فقط.', 'Reconnect LinkedIn and allow the advertising permissions. The current connection covers the Page only.'],
  currency_not_sar: ['حساب إعلانات لينكدإن المختار ليس بالريال السعودي. اختر حساباً عملته SAR.', 'The chosen LinkedIn ad account is not in Saudi riyals. Choose an account whose currency is SAR.'],
  account_not_active: ['حساب إعلانات لينكدإن هذا غير نشط أو لا تملك فيه صلاحية إنشاء الحملات.', 'This LinkedIn ad account is not active, or your role on it cannot create campaigns.'],
  test_account: ['هذا حساب اختبار في لينكدإن ولا يعرض إعلانات. اختر حساباً حقيقياً.', 'This is a LinkedIn test account and never shows ads. Choose a real account.'],
  account_not_listed: ['لم يعد هذا الحساب ظاهراً في لينكدإن لعضوك. حدّث القائمة.', 'LinkedIn no longer lists this account for your member. Refresh the list.'],
  campaigns_active: ['لا يمكن تغيير الحساب بينما تحجز حملات لينكدإن مبالغ من المحفظة. أنهِ الحملات أولاً.', 'The account cannot change while LinkedIn campaigns hold wallet money. End those campaigns first.'],
  wassel_not_billing_admin: ['وصل ليست مسؤولة الفوترة بعد. أكمل الخطوات في الحسابات المتصلة ثم اضغط «تحقق مرة أخرى».', 'Wassel isn’t billing admin yet. Finish the steps in Connections, then choose “Check again”.'],
  billing_hold: ['أوقف لينكدإن الحساب للفوترة حتى تُدخل وصل بيانات الدفع، وهذه خطوة وصل لا خطوتك. إذا بقي ذلك أكثر من يوم عمل فتواصل مع وصل، ثم اضغط «تحقق مرة أخرى». لم يُحجز مبلغ.', 'LinkedIn holds the account for billing until Wassel enters its payment details; that is Wassel’s step, not yours. If it stays for more than a working day, contact Wassel, then choose “Check again”. No money was held.'],
  already_created: ['لهذه الحملة حملة لينكدإن قائمة بالفعل. شغّلها أو أنهِها من القائمة.', 'This campaign already has a LinkedIn campaign. Turn it on or end it from the list.'],
  campaign_used: ['استُخدمت حملة وصل هذه على لينكدإن من قبل. أنشئ حملة وصل جديدة لتشغيل آخر على لينكدإن.', 'This Wassel campaign was already used on LinkedIn. Create a new Wassel campaign for another LinkedIn run.'],
  billing_stop_requested: ['طلب إيقاف دفع وصل مسجل. لن تعمل أي حملة جديدة. أزل وصل من مسؤولية الفوترة في Campaign Manager.', 'A request to stop Wassel paying is recorded. No new campaign can turn on. Remove Wassel as billing admin in Campaign Manager.'],
  outside_spend: ['هناك إنفاق سابق على حملات خارج وصل في حساب لينكدإن. لا يمكن تشغيل حملات جديدة حتى يمر 30 يوماً على آخر إنفاق منها.', 'The LinkedIn account has past spend on campaigns outside Wassel. New campaigns cannot turn on until 30 days after that spend.'],
  post_required: ['أدخل رابط منشور صفحة لينكدإن أو معرّفه.', 'Enter a LinkedIn Page post link or ID.'],
  linkedin_unavailable: ['تعذر الوصول إلى لينكدإن الآن. أعد المحاولة بعد قليل.', 'LinkedIn could not be reached now. Try again shortly.'],
  linkedin_request_refused: ['رفض لينكدإن الطلب. راجع الحساب والمنشور والميزانية ثم أعد المحاولة.', 'LinkedIn refused the request. Review the account, post and budget, then try again.'],
  campaign_unavailable: ['تعذر قراءة حملات لينكدإن الآن. أعد المحاولة.', 'LinkedIn campaigns could not be read now. Try again.'],
  campaign_not_found: ['لم تعد حملة لينكدإن هذه في القائمة. حدّث الصفحة.', 'This LinkedIn campaign is no longer in the list. Refresh the page.'],
  campaign_state_unclear: ['نتيجة تشغيل سابقة غير مؤكدة. تحقق من الحالة في لينكدإن؛ لن ترسل وصل أمراً مكرراً.', 'An earlier turn-on has an unclear outcome. Check its state at LinkedIn; Wassel will not send it again.'],
  enable_refused: ['رفض لينكدإن تشغيل الحملة، وأُلغي الحجز. لا يمكن تشغيل حملة وصل هذه على لينكدإن مرة أخرى؛ أنشئ حملة وصل جديدة للمحاولة من جديد.', 'LinkedIn refused to turn on the campaign, and the hold was released. This Wassel campaign can’t turn on again on LinkedIn; create a new Wassel campaign to try again.'],
  enable_unconfirmed: ['لم يتأكد تشغيل الحملة في لينكدإن. الحجز باقٍ؛ اضغط «تحقق في لينكدإن».', 'LinkedIn did not confirm the turn-on. The hold remains; choose “Check at LinkedIn”.'],
  pause_unconfirmed: ['لم يتأكد إيقاف الحملة في لينكدإن. لم يتغير الحجز؛ أعد المحاولة.', 'LinkedIn did not confirm the pause. The hold did not change; try again.'],
  fee_notice_required: ['اقرأ إشعار رسوم وصل الحالي ووافق عليه قبل تشغيل الحملة. لم يُحجز مبلغ ولم يُرسل شيء إلى لينكدإن.', 'Read and accept Wassel’s current fee notice before turning on the campaign. No money was held and nothing was sent to LinkedIn.'],
  platform_billing_unavailable: ['تسوية إنفاق لينكدإن غير متاحة بعد، فلم تُشغّل الحملة.', 'LinkedIn spend settlement is not available yet, so the campaign was not turned on.'],
  insights_unavailable: ['تعذر حفظ أرقام لينكدإن اليومية. أعد التحديث.', 'LinkedIn’s daily figures could not be saved. Update again.'],
  early_close_failed: ['توقفت الحملة لكن لم يكتمل تسجيل إنهائها أو تسويتها. الحملة في حالة إنهاء والحجز باقٍ؛ أعد المحاولة، ويُعاد غير المستخدم بعد 24 ساعة من تسجيل الطلب.', 'The campaign paused, but its ending or settlement was not completed. It is ending and its hold remains; try again. Unused money returns 24 hours after the request is recorded.'],
  early_close_not_due: ['لم تمر 24 ساعة على طلب إنهاء الحملة. الحجز باقٍ لتسوية أي إنفاق يبلغه لينكدإن قبل الإغلاق.', '24 hours have not passed since the campaign ending was requested. The hold remains to settle spend LinkedIn reports before closing.'],
  egress_refused: ['منعت إعدادات الأمان هذا الطلب. تواصل مع وصل؛ لم يتغير شيء.', 'Security settings refused this request. Contact Wassel; nothing changed.'],
};

export function linkedinAdsErrorText(error: unknown, ar: boolean): string {
  if (error instanceof LinkedinRequestError && error.code === 'already_created' && error.campaignName) return ar
    ? `للحملة «${error.campaignName}» حملة لينكدإن قائمة بالفعل. شغّلها أو أنهِها من القائمة.`
    : `“${error.campaignName}” already has a LinkedIn campaign. Turn it on or end it from the list.`;
  if (error instanceof LinkedinRequestError && error.code === 'outside_spend' && error.campaigns.length) {
    const names = error.campaigns.map(campaign => campaign.name).join(ar ? '، ' : ', ');
    const dates = [...new Set(error.campaigns.map(campaign => campaign.clears_on).filter((value): value is string => Boolean(value)))]
      .map(value => formatDate(value, new Date(), ar ? 'ar' : 'en')).join(ar ? '، ' : ', ');
    return ar
      ? `يوجد إنفاق سابق على حملات خارج وصل في لينكدإن: ${names}. لا يمكن التراجع عن الإنفاق السابق.${dates ? ` لا يمكن تشغيل حملات جديدة حتى ${dates}.` : ''}`
      : `There is past spend on LinkedIn campaigns outside Wassel: ${names}. Past spend cannot be undone.${dates ? ` New campaigns cannot turn on until ${dates}.` : ''}`;
  }
  if (error instanceof LinkedinRequestError && error.code === 'pause_unconfirmed' && error.campaigns.length) {
    const names = error.campaigns.map(campaign => campaign.name).join(ar ? '، ' : ', ');
    return ar
      ? `لم يتأكد إيقاف: ${names}. بقي إيقاف الدفع مسجلاً؛ تحقق من هذه الحملات في لينكدإن قبل أي تشغيل آخر.`
      : `Pause was not confirmed for: ${names}. The payment stop remains recorded; check these campaigns at LinkedIn before turning anything else on.`;
  }
  if (error instanceof LinkedinRequestError && error.code === 'enable_refused' && error.holdKept) return ar
    ? 'رفض لينكدإن تشغيل الحملة، لكن لم تتأكد وصل من إلغاء الحجز. الحجز باقٍ؛ راجع المحفظة قبل إعادة المحاولة.'
    : 'LinkedIn refused to turn on the campaign, but Wassel could not confirm releasing the hold. The hold remains; review the wallet before retrying.';
  const pair = error instanceof LinkedinRequestError && error.status !== 403 && error.status !== 401 ? REFUSALS[error.code] : undefined;
  if (pair) return ar ? pair[0] : pair[1];
  // The remaining shared codes (wallet, hold, request, permission, module, network) carry no platform name.
  return googleAdsErrorText(error instanceof LinkedinRequestError ? new GoogleRequestError(error.status, error.code, error.neededSar) : error, ar);
}

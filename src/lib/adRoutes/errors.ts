import { AdRouteRequestError } from './client';

type Pair = [string, string];
export type AdRoutePlatform = 'tiktok' | 'snapchat';

const NAMES: Record<AdRoutePlatform, Pair> = { tiktok: ['تيك توك', 'TikTok'], snapchat: ['سناب شات', 'Snapchat'] };

function refusals(platform: AdRoutePlatform): Record<string, Pair> {
  const [ar, en] = NAMES[platform];
  return {
    tiktok_ads_disabled: ['إعلانات تيك توك غير مفعّلة لهذه الشركة بعد.', 'TikTok ads are not switched on for this company yet.'],
    tiktok_auth_disabled: ['ربط حساب إعلانات تيك توك غير مفعّل لهذه الشركة بعد.', 'Connecting a TikTok ad account is not switched on for this company yet.'],
    tiktok_auth_not_configured: ['إعدادات ربط تيك توك في وصل غير مكتملة. تواصل مع وصل؛ لم يتغير شيء.', "Wassel's TikTok connection settings are incomplete. Contact Wassel; nothing changed."],
    tiktok_campaigns_disabled: ['إنشاء حملات تيك توك غير مفعّل لهذه الشركة بعد.', 'Creating TikTok campaigns is not switched on for this company yet.'],
    snapchat_campaigns_disabled: ['حملات سناب شات غير مفعّلة لهذه الشركة بعد.', 'Snapchat campaigns are not switched on for this company yet.'],
    snapchat_login_required: ['اربط حساب سناب شات من الحسابات المتصلة أولاً، ثم أعد المحاولة.', 'Connect Snapchat in Connections first, then try again.'],
    snapchat_unavailable: ['تعذر الوصول إلى سناب شات الآن. لم يتغير شيء؛ أعد المحاولة بعد قليل.', 'Snapchat could not be reached now. Nothing changed; try again shortly.'],
    tiktok_unavailable: ['تعذر الوصول إلى تيك توك الآن. لم يتغير شيء؛ أعد المحاولة بعد قليل.', 'TikTok could not be reached now. Nothing changed; try again shortly.'],
    ad_account_not_found: ['لم يعد حساب الإعلانات هذا ضمن حساباتك في سناب شات. حدّث القائمة.', 'This ad account is no longer among your Snapchat accounts. Refresh the list.'],
    account_not_connected: [`حساب إعلانات ${ar} هذا غير متصل. أعد ربطه ثم حاول مرة أخرى.`, `This ${en} ad account is not connected. Reconnect it, then try again.`],
    currency_not_sar: [`حساب إعلانات ${ar} هذا ليس بالريال السعودي. اختر حساباً عملته SAR.`, `This ${en} ad account is not in Saudi riyals. Choose an account whose currency is SAR.`],
    creative_not_found: [`لم يعد الحساب أو الفيديو المختار ضمن ما تعرضه ${ar}. أعد تحميل الاختيارات ثم اختر مرة أخرى؛ لم يُرسل شيء.`, `The chosen account or video is no longer among what ${en} lists. Reload the choices and choose again; nothing was sent.`],
    tiktok_not_sent: ['لم تُرسل الحملة إلى تيك توك: بعض بياناتها لا تقبلها المنصة. راجع الحقول ثم أعد المحاولة.', 'Nothing was sent to TikTok: some details are not accepted. Review the fields and try again.'],
    snapchat_not_sent: ['لم تُرسل الحملة إلى سناب شات: بعض بياناتها لا تقبلها المنصة. راجع الحقول ثم أعد المحاولة.', 'Nothing was sent to Snapchat: some details are not accepted. Review the fields and try again.'],
    report_unavailable: [`تعذر قراءة أرقام ${ar} الآن. لم يتغير شيء؛ أعد المحاولة.`, `${en}'s numbers could not be read now. Nothing changed; try again.`],
    insights_unavailable: [`تعذر حفظ أرقام ${ar}. أعد التحديث.`, `${en}'s numbers could not be saved. Update again.`],
    accounts_unavailable: ['تعذر قراءة حسابات الإعلانات الآن. أعد المحاولة.', 'Ad accounts could not be read now. Try again.'],
    campaign_unavailable: [`تعذر قراءة حملات ${ar} الآن. أعد المحاولة.`, `${en} campaigns could not be read now. Try again.`],
    campaign_not_found: [`لم تعد حملة ${ar} هذه في القائمة. حدّث الصفحة.`, `This ${en} campaign is no longer in the list. Refresh the page.`],
    campaign_not_readable: ['لا يمكنك استخدام حملة وصل هذه. اختر حملة تملك صلاحية قراءتها.', 'You cannot use this Wassel campaign. Choose one you can read.'],
    invalid_lifetime_budget: ['أدخل ميزانية كاملة أعلى من الحد الأدنى، بحد أقصى منزلتين عشريتين.', 'Enter a lifetime budget above the minimum, with at most two decimal places.'],
    invalid_schedule: ['يجب أن تكون النهاية بعد البداية وفي المستقبل.', 'The end must follow the start and be in the future.'],
    invalid_bid: ['أدخل حد مزايدة بين 0.01 و500 بحد أقصى منزلتين عشريتين.', 'Enter a bid between 0.01 and 500 with at most two decimal places.'],
    egress_refused: ['منعت إعدادات الأمان هذا الطلب. تواصل مع وصل؛ لم يتغير شيء.', 'Security settings refused this request. Contact Wassel; nothing changed.'],
    invalid_request: ['بعض الحقول غير مكتملة أو غير صالحة. راجعها ثم أعد المحاولة.', 'Some fields are incomplete or invalid. Review them and try again.'],
    invalid_json: ['تعذر قراءة الطلب. أعد تحميل الصفحة ثم حاول مرة أخرى.', 'The request could not be read. Reload the page and try again.'],
    body_too_large: ['الطلب أكبر من الحد المسموح. اختصر النصوص ثم أعد المحاولة.', 'The request is too large. Shorten the text and try again.'],
    method_not_allowed: ['هذا الإجراء غير متاح. حدّث الصفحة ثم أعد المحاولة.', 'This action is not available. Refresh the page and try again.'],
    sign_in_required: ['سجّل الدخول مرة أخرى للمتابعة.', 'Sign in again to continue.'],
    permission_required: ['لا تملك الصلاحية لهذا الإجراء. اطلبها من مسؤول مساحة العمل.', 'You do not have permission for this action. Ask your workspace administrator.'],
    backend_unavailable: ['تعذر الوصول إلى مساحة العمل. أعد المحاولة بعد قليل.', 'The workspace could not be reached. Try again shortly.'],
    network: ['تعذر الوصول إلى الخادم. تحقق من الاتصال ثم أعد المحاولة.', 'The server could not be reached. Check the connection and try again.'],
    MODULE_NOT_IN_PLAN: ['الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.'],
    MODULE_STATE_UNAVAILABLE: ['تعذر التحقق من باقة الإعلانات المدفوعة. لم يتغير شيء؛ أعد المحاولة.', 'The paid-ads plan could not be checked. Nothing changed; try again.'],
  };
}

/** What a TikTok advertiser authorization that came back with an error means (the callback's `tiktok_ads_error`). */
const CALLBACK: Record<string, Pair> = {
  access_denied: ['لم يكتمل الربط: لم تُمنح الموافقة في تيك توك.', 'The connection was not completed: TikTok approval was not given.'],
  no_advertisers: ['لم تُعد تيك توك أي حساب إعلانات مخوّل. اختر حساباً واحداً على الأقل في صفحة الموافقة.', 'TikTok returned no authorized ad account. Choose at least one account on the approval page.'],
  expired_state: ['انتهت مهلة الربط. ابدأ الربط مرة أخرى.', 'The connection timed out. Start it again.'],
  module_not_in_plan: ['الإعلانات المدفوعة ليست ضمن باقة شركتك.', 'Paid ads are not part of your company’s plan.'],
  managed_business: ['هذا الحساب تديره وصل ولا يمكن ربطه كحساب للعميل.', 'This account is managed by Wassel and cannot be connected as the client’s own.'],
};

const GENERIC: Pair = ['لم يكتمل الإجراء. لم تُرسل وصل طلباً مكرراً؛ أعد المحاولة أو تواصل مع الدعم.', 'The action was not completed. Wassel did not send a duplicate request; try again or contact support.'];

export function adRouteErrorText(error: unknown, ar: boolean, platform: AdRoutePlatform): string {
  const table = refusals(platform);
  const pair = error instanceof AdRouteRequestError && error.status === 403 ? table.permission_required!
    : error instanceof AdRouteRequestError && error.status === 401 ? table.sign_in_required!
      : error instanceof AdRouteRequestError ? table[error.code] : undefined;
  return ar ? (pair ?? GENERIC)[0] : (pair ?? GENERIC)[1];
}

export function tiktokCallbackErrorText(code: string, ar: boolean): string {
  const pair = CALLBACK[code] ?? refusals('tiktok')[code] ?? ['تعذر إكمال ربط حساب إعلانات تيك توك. ابدأ الربط مرة أخرى.', 'The TikTok ad account could not be connected. Start again.'];
  return ar ? pair[0] : pair[1];
}

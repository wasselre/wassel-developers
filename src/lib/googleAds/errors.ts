import { formatDate } from '@/components/ui/standard/dates';
import { GoogleRequestError } from './client';
import { GOOGLE_TOTAL_BUDGET_DAYS } from './schedule';

type Pair = [string, string];

const REFUSALS: Record<string, Pair> = {
  google_campaigns_disabled: ['حملات Google غير مفعّلة لهذه الشركة بعد.', 'Google campaigns are not switched on for this company yet.'],
  google_billing_disabled: ['ربط الدفع من وصل غير مفعّل لهذه الشركة بعد.', 'Wassel-paid billing is not switched on for this company yet.'],
  fee_notice_disabled: ['إشعار رسوم الإعلانات غير مفعّل الآن.', 'The advertising fee notice is not available now.'],
  fee_notice_unavailable: ['تعذر قراءة الرسوم الحالية. لم يتغير شيء؛ أعد المحاولة.', 'The current fee could not be read. Nothing changed; try again.'],
  fee_changed: ['تغيّرت الرسوم منذ فتح الإشعار. راجع الرقم الجديد ثم وافق عليه.', 'The fee changed while the notice was open. Review the new number before accepting it.'],
  fee_notice_required: ['اقرأ إشعار رسوم وصل الحالي ووافق عليه قبل تشغيل الحملة. لم يُحجز مبلغ ولم تُرسل الحملة إلى Google.', 'Read and accept Wassel’s current fee notice before turning on the campaign. No money was held and nothing was sent to Google.'],
  customer_not_connected: ['اختر حساب Google Ads متصلاً وقابلاً للقراءة من الحسابات المتصلة. لا يمكن أن يكون حساب مدير.', 'Choose a connected, readable Google Ads client account in Connections. A manager account cannot be used.'],
  currency_not_sar: ['حساب Google Ads المختار ليس بالريال السعودي. اختر حساباً عملته SAR.', 'The chosen Google Ads account is not in Saudi riyals. Choose an account whose currency is SAR.'],
  outside_spend: ['هناك إنفاق على حملات أخرى في حساب Google خلال آخر 30 يوماً أو اليوم. أوقفها قبل تشغيل حملة تدفع لها وصل.', 'The Google account has spend on other campaigns in the last 30 days or today. Stop that spend before turning on a Wassel-paid campaign.'],
  outside_spend_unavailable: ['تعذر التحقق من إنفاق الحساب الآخر. لم يُحجز مبلغ ولم تُشغّل الحملة؛ أعد المحاولة.', 'Other account spend could not be checked. No money was held and the campaign was not turned on; try again.'],
  outside_spend_log_unavailable: ['تعذر حفظ سجل الإنفاق الخارجي. لم تبدأ تسوية جديدة؛ أعد المحاولة.', 'The outside-spend audit could not be saved. No new settlement started; try again.'],
  other_campaigns_running: ['تعمل حملات أخرى في حساب Google هذا. أوقفها قبل جعل وصل الجهة الدافعة.', 'Other campaigns are running in this Google account. Pause them before making Wassel the payer.'],
  billing_stop_requested: ['طلب إيقاف دفع وصل مسجل. لن تعمل أي حملة جديدة حتى تنهي إعداد الدفع النشط في إعدادات الفوترة في Google Ads أو عبر دعم Google.', 'A request to stop Wassel paying is recorded. No new campaign can turn on until you end the active billing setup in Google Ads billing settings or through Google support.'],
  spending_protection_unavailable: ['مراقب إنفاق وصل لا يعمل بعد على حساب Google هذا، فلم يتغير شيء: لم يُحجز مبلغ ولم يُرسل شيء إلى Google. أعد المحاولة بعد دقائق، وتواصل مع وصل إذا تكرر ذلك.', 'Wassel’s spend watcher isn’t covering this Google account yet, so nothing changed: no money was held and nothing was sent to Google. Try again in a few minutes, and contact Wassel if this continues.'],
  billing_stop_unconfirmed: ['لم تتأكد Google من إزالة إعداد الدفع. تحقق من الحالة قبل إعادة المحاولة.', 'Google did not confirm removal of the billing setup. Check its state before retrying.'],
  early_close_failed: ['توقفت الحملة لكن لم يكتمل تسجيل إنهائها أو تسويتها الحالية. الحملة في حالة إنهاء والحجز باقٍ؛ أعد المحاولة، ويُعاد غير المستخدم بعد 24 ساعة من تسجيل الطلب.', 'The campaign paused, but its ending or current settlement was not completed. It is ending and its hold remains; try again. Unused money returns 24 hours after the request is recorded.'],
  early_close_not_due: ['لم تمر 24 ساعة على طلب إنهاء الحملة. الحجز باقٍ لتسوية أي إنفاق تبلغه Google قبل الإغلاق.', '24 hours have not passed since the campaign ending was requested. The hold remains to settle spend Google reports before closing.'],
  close_too_early: ['لم يحن وقت الإغلاق الاعتيادي للحجز. استخدم إنهاء الحملة بعد تأكيد إيقافها وتسوية إنفاقها.', 'The hold is not due for its scheduled close. End the campaign after confirming its pause and settling its spend.'],
  client_billing_missing: ['لا يوجد في حساب Google Ads هذا إعداد دفع معتمد وساري، فلن تعرض Google الإعلانات. أضف طريقة دفع من الفوترة في Google Ads وانتظر اعتمادها، ثم أعد المحاولة. لم تُشغّل الحملة.', 'This Google Ads account has no approved, current billing setup, so Google would not show the ads. Add a payment method in Google Ads billing, wait for Google to approve it, then try again. The campaign was not turned on.'],
  client_billing_unavailable: ['تعذر قراءة إعداد الدفع في حساب Google Ads. لم تُشغّل الحملة؛ أعد المحاولة بعد قليل.', 'The Google Ads account’s billing could not be read. The campaign was not turned on; try again shortly.'],
  wassel_billing_active: ['تُظهر Google أو سجلات وصل أن إعداد دفع وصل لهذا الحساب لم ينتهِ بعد، فلا يمكن تشغيل الحملة على أن يدفع حسابك لـ Google. لم يتغير شيء؛ تواصل مع وصل.', 'Google or Wassel’s records show that Wassel’s billing setup for this account has not ended, so the campaign can’t turn on with your own account paying Google. Nothing changed; contact Wassel.'],
  enable_refused_client_pays: ['رفضت Google تشغيل الحملة. لم يُحجز أي مبلغ من محفظتك. راجع صلاحيات حساب Google Ads وإعداد الدفع فيه، ثم أعد المحاولة.', 'Google refused to turn on the campaign. Nothing was held from your wallet. Review the Google Ads account’s access and billing, then try again.'],
  enable_unconfirmed_client_pays: ['لم تتأكد نتيجة التشغيل. لم يُحجز أي مبلغ من محفظتك. تحقق في Google؛ لم تُرسل وصل أمر تشغيل ثانياً.', 'The turn-on outcome is unclear. Nothing was held from your wallet. Check at Google; Wassel did not send a second turn-on.'],
  wassel_not_payer: ['لم تتأكد Google من أن وصل هي الجهة الدافعة. أكمل ربط الدفع من الحسابات المتصلة ثم تحقق مرة أخرى.', 'Google has not confirmed Wassel as the payer. Complete billing setup in Connections, then check again.'],
  payments_account_missing: ['حساب الدفع المطلوب غير متاح للمدير بالريال السعودي. تواصل مع وصل؛ لم يتغير شيء.', 'The required SAR payments account is not available to the manager. Contact Wassel; nothing changed.'],
  manager_not_configured: ['إعدادات مدير Google الخاصة بوصل غير مكتملة. تواصل مع وصل.', 'Wassel’s Google manager settings are incomplete. Contact Wassel.'],
  manager_token_unavailable: ['تعذر التحقق من وصول مدير Google. أعد المحاولة، وتواصل مع وصل إذا تكرر ذلك.', 'Google manager access could not be verified. Try again, and contact Wassel if this continues.'],
  manager_link_required: ['اربط حساب Google Ads بمدير وصل أولاً، ثم اجعل وصل الجهة الدافعة.', 'Link the Google Ads account to Wassel’s manager first, then make Wassel the payer.'],
  manager_link_not_pending: ['ربط المدير ليس في حالة تسمح بالقبول. اضغط «تحقق مرة أخرى» أو تواصل مع وصل.', 'The manager link is not in a state that can be accepted. Check again or contact Wassel.'],
  manager_link_unconfirmed: ['لم تتأكد Google من ربط المدير. اضغط «تحقق مرة أخرى» قبل إعادة المحاولة.', 'Google did not confirm the manager link. Check again before retrying.'],
  billing_setup_unconfirmed: ['لم تتأكد Google من إعداد الدفع. اضغط «تحقق مرة أخرى» قبل إعادة المحاولة.', 'Google did not confirm billing setup. Check again before retrying.'],
  billing_link_unavailable: ['تعذر حفظ حالة ربط الدفع. أعد المحاولة قبل تشغيل أي حملة.', 'The billing-link state could not be saved. Try again before turning on any campaign.'],
  google_response_invalid: ['وصل رد غير مفهوم من Google. لم تُرسل طلباً مكرراً؛ تحقق مرة أخرى.', 'Google returned an unreadable response. No duplicate request was sent; check again.'],
  google_request_refused: ['رفضت Google الطلب. راجع صلاحيات الحساب والدفع ثم أعد المحاولة.', 'Google refused the request. Review account and billing access, then try again.'],
  google_unavailable: ['تعذر الوصول إلى Google الآن. أعد المحاولة بعد قليل.', 'Google could not be reached now. Try again shortly.'],
  egress_refused: ['منعت إعدادات الأمان هذا الطلب. تواصل مع وصل؛ لم يتغير شيء.', 'Security settings refused this request. Contact Wassel; nothing changed.'],
  campaign_unavailable: ['تعذر قراءة حملات Google الآن. أعد المحاولة.', 'Google campaigns could not be read now. Try again.'],
  campaign_not_found: ['لم تعد حملة Google هذه موجودة في القائمة. حدّث الصفحة.', 'This Google campaign is no longer in the list. Refresh the page.'],
  campaign_not_readable: ['لا يمكنك استخدام حملة وصل هذه. اختر حملة تملك صلاحية قراءتها.', 'You cannot use this Wassel campaign. Choose one you can read.'],
  campaign_state_unclear: ['نتيجة تشغيل سابقة غير مؤكدة. تحقق من الحالة في Google؛ لن ترسل وصل أمر تشغيل مكرراً.', 'An earlier enable has an unclear outcome. Check its state in Google; Wassel will not send a duplicate enable.'],
  enable_refused: ['رفضت Google تشغيل الحملة، وألغت وصل الحجز. لا يمكن تشغيل حملة وصل هذه على Google مرة أخرى؛ راجع صلاحيات الحساب والدفع ثم أنشئ حملة وصل جديدة.', 'Google refused to turn on the campaign, and Wassel released the hold. This Wassel campaign can’t turn on again on Google; review account and billing access, then create a new Wassel campaign.'],
  enable_unconfirmed: ['لم تتأكد نتيجة التشغيل، والحجز ما زال قائماً. تحقق في Google؛ لم تُرسل وصل أمر تشغيل ثانياً.', 'The enable outcome is unclear, and the wallet hold is still in place. Check at Google; Wassel did not send a second enable.'],
  pause_unconfirmed: ['لم تتأكد نتيجة الإيقاف. تحقق من الحالة في Google قبل أي تشغيل آخر.', 'The pause outcome is unclear. Check the campaign in Google before turning anything else on.'],
  hold_required: ['لم يُفتح حجز الميزانية المطلوب، فلم تُشغّل الحملة.', 'The required budget hold was not opened, so the campaign was not turned on.'],
  hold_closed: ['انتهت هذه الحملة وسُوّي إنفاقها. أنشئ حملة جديدة بدلاً من إعادة تشغيلها.', 'This campaign has ended and its spend was settled. Create a new campaign instead of turning it back on.'],
  hold_not_found: ['لا يوجد حجز مفتوح لهذه الحملة لتحديث أرقامها.', 'This campaign has no open hold to update.'],
  hold_unavailable: ['تعذر قراءة حجز الحملة. أعد المحاولة.', 'The campaign hold could not be read. Try again.'],
  managed_holds_disabled: ['حجوز ميزانية الإعلانات التي تدفعها وصل غير مفعّلة بعد، فلم تُشغّل الحملة.', 'Wallet holds for Wassel-paid ads are not switched on, so the campaign was not turned on.'],
  platform_billing_unavailable: ['تسوية إنفاق Google غير متاحة بعد، فلم تُشغّل الحملة.', 'Google spend settlement is not available yet, so the campaign was not turned on.'],
  wallet_insufficient: ['رصيد المحفظة لا يكفي لحجز الميزانية مع رسوم وصل. اشحن المحفظة ثم أعد المحاولة.', 'The wallet does not have enough for the budget plus Wassel’s fee. Top it up, then try again.'],
  wallet_unavailable: ['تعذر الوصول إلى محفظة الإعلانات. لم تُشغّل الحملة؛ أعد المحاولة.', 'The advertising wallet could not be reached. The campaign was not turned on; try again.'],
  connection_mode_unavailable: ['تعذر التحقق من الجهة التي تدفع للمنصة، فلم تُشغّل الحملة.', 'The platform payer could not be verified, so the campaign was not turned on.'],
  campaign_binding_required: ['تجاوز الإنفاق الميزانية ولا يمكن إيقاف الحملة قبل ربط معرّفها. تواصل مع وصل.', 'Spend exceeded budget, but the campaign cannot be paused until its id is linked. Contact Wassel.'],
  invalid_lifetime_budget: ['أدخل ميزانية كاملة موجبة بالريال السعودي وبحد أقصى منزلتين عشريتين.', 'Enter a positive lifetime budget in SAR with at most two decimal places.'],
  campaign_end_required: ['حدد تاريخ انتهاء للحملة قبل تشغيلها.', 'Set a campaign end date before turning it on.'],
  invalid_daily_spend: ['أرقام الإنفاق اليومية غير صالحة. لم تُسجّل تسوية جديدة.', 'The daily spend figures are invalid. No new settlement was recorded.'],
  insights_unavailable: ['تعذر حفظ أرقام Google اليومية. أعد التحديث.', 'Google’s daily figures could not be saved. Update again.'],
  preflight_blocked: ['لم تجتز الحملة فحص الإعلان. راجع النص والرابط قبل تشغيلها.', 'The campaign did not pass the advertising check. Review its copy and landing page before turning it on.'],
  campaign_not_editable: ['لا يمكن تعديل هذه الحملة الآن: تُعدَّل الحملة المتوقفة أو العاملة فقط قبل يومها الأخير. لم يتغير شيء.', 'This campaign can’t be edited now: only a paused or running campaign can be edited, before its last day ends. Nothing changed.'],
  budget_hold_open: ['هذه الحملة تحجز ميزانيتها من محفظتك، فلا تتغير الميزانية ما دام الحجز مفتوحاً. لم يتغير شيء.', 'This campaign holds its budget from your wallet, so the budget can’t change while that hold is open. Nothing changed.'],
  change_in_progress: ['تعديل آخر على هذه الحملة ما زال ينتظر رد Google. انتظر قليلاً ثم أعد فتح الحملة.', 'Another change to this campaign is still waiting for Google’s answer. Wait a moment, then open the campaign again.'],
  change_not_recorded: ['تعذر تسجيل التعديل، فلم يُرسل إلى Google. أعد المحاولة.', 'The change could not be recorded, so it was not sent to Google. Try again.'],
  change_unconfirmed: ['أُرسل التعديل لكن لم تتأكد نتيجته في Google بعد. أعد فتح الحملة لترى ما لدى Google قبل أي تعديل آخر.', 'The change was sent, but Google hasn’t confirmed it yet. Open the campaign again to see what Google has before changing anything else.'],
  edit_refused: ['رفضت Google هذا التعديل، ولم يتغير شيء.', 'Google refused this change, and nothing changed.'],
  budget_not_campaign_total: ['لم تعد هذه الحملة تصرف من ميزانيتها الكلية الخاصة في Google، فلا تغيّرها وصل. عدّلها من Google Ads.', 'This campaign no longer spends from its own total budget at Google, so Wassel won’t change it. Change it in Google Ads.'],
  budget_changed_outside: ['رُبطت هذه الحملة بميزانية أخرى خارج وصل، فلا تغيّرها وصل. راجعها في Google Ads.', 'This campaign was moved to a different budget outside Wassel, so Wassel won’t change it. Check it in Google Ads.'],
  campaign_shape_changed: ['تغيّرت هذه الحملة في Google Ads (لم تعد فيها مجموعة إعلانية واحدة وإعلان واحد)، فلا تعدّلها وصل. عدّلها من Google Ads.', 'This campaign was changed in Google Ads (it no longer has one ad group and one ad), so Wassel won’t edit it. Edit it in Google Ads.'],
  keyword_exists: ['هذه الكلمة المفتاحية موجودة في الحملة بنوع المطابقة نفسه.', 'That keyword is already in the campaign with the same match type.'],
  keyword_limit: ['تحتفظ حملة وصل بـ 20 كلمة مفتاحية كحد أقصى. احذف كلمة قبل إضافة أخرى.', 'A Wassel campaign keeps at most 20 keywords. Remove one before adding more.'],
  keyword_not_found: ['لم تعد هذه الكلمة المفتاحية في الحملة لدى Google. أعد فتح الحملة.', 'That keyword is no longer in the campaign at Google. Open the campaign again.'],
  last_keyword: ['تحتاج حملة البحث كلمة مفتاحية واحدة على الأقل، فلا يمكن حذف آخر كلمة. يمكنك إيقافها بدلاً من ذلك.', 'A Search campaign needs at least one keyword, so the last one can’t be removed. You can pause it instead.'],
  ad_not_found: ['لم يعد هذا الإعلان هو إعلان الحملة لدى Google. أعد فتح الحملة.', 'That ad is no longer the campaign’s ad at Google. Open the campaign again.'],
  invalid_request: ['بعض الحقول غير مكتملة أو غير صالحة. راجعها ثم أعد المحاولة.', 'Some fields are incomplete or invalid. Review them and try again.'],
  invalid_json: ['تعذر قراءة الطلب. أعد تحميل الصفحة ثم حاول مرة أخرى.', 'The request could not be read. Reload the page and try again.'],
  body_too_large: ['الطلب أكبر من الحد المسموح. اختصر النصوص ثم أعد المحاولة.', 'The request is too large. Shorten the text and try again.'],
  invalid_route: ['نوع إشعار الرسوم هذا غير متاح.', 'This fee-notice route is not available.'],
  method_not_allowed: ['هذا الإجراء غير متاح. حدّث الصفحة ثم أعد المحاولة.', 'This action is not available. Refresh the page and try again.'],
  sign_in_required: ['سجّل الدخول مرة أخرى للمتابعة.', 'Sign in again to continue.'],
  permission_required: ['لا تملك الصلاحية لهذا الإجراء. اطلبها من مسؤول مساحة العمل.', 'You do not have permission for this action. Ask your workspace administrator.'],
  backend_unavailable: ['تعذر الوصول إلى مساحة العمل. أعد المحاولة بعد قليل.', 'The workspace could not be reached. Try again shortly.'],
  network: ['تعذر الوصول إلى الخادم. تحقق من الاتصال ثم أعد المحاولة.', 'The server could not be reached. Check the connection and try again.'],
  MODULE_NOT_IN_PLAN: ['الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.'],
  module_not_in_plan: ['الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.'],
  MODULE_STATE_UNAVAILABLE: ['تعذر التحقق من باقة الإعلانات المدفوعة. لم يتغير شيء؛ أعد المحاولة.', 'The paid-ads plan could not be checked. Nothing changed; try again.'],
};

/**
 * Google refusal codes Wassel can say in plain words (Google Ads API v26 error enums: CampaignError,
 * CampaignBudgetError, DateRangeError, DateError, PolicyFindingError). Anything else is shown in Google's own words.
 */
const GOOGLE_CODES: Record<string, (extra: { minimum?: string; topics?: string; field?: string }) => Pair> = {
  // Google's error is newer than the API version Wassel uses (v26), so v26 has no name for it. Live on 7 Dec 2026 a
  // total-budget campaign shorter than 4 whole days was refused this way.
  UNKNOWN: ({ field }) => field === 'start_date_time' || field === 'end_date_time'
    ? ['لم تقبل Google تاريخي الحملة. مع الميزانية الكاملة تحتاج 4 أيام كاملة على الأقل و90 يوماً على الأكثر.', 'Google didn’t accept the campaign’s dates. With a total budget it needs at least 4 whole days and at most 90.']
    : ['رفضت Google بخطأ أحدث من إصدار Google Ads الذي تستخدمه وصل، فلا اسم له هنا. إن كانت المدة أقل من 4 أيام كاملة فهذا هو السبب غالباً.', 'Google refused with an error newer than the Google Ads version Wassel uses, so it has no name here. If the schedule is under 4 whole days, that is the likely cause.'],
  BUDGET_BELOW_PER_DAY_MINIMUM: ({ minimum }) => minimum
    ? [`الميزانية أقل مما تقبله Google لهذه التواريخ. أقل ميزانية كاملة تقبلها: ${minimum}.`, `The budget is below what Google takes for these dates. The smallest total budget it takes: ${minimum}.`]
    : ['الميزانية أقل مما تقبله Google لهذه التواريخ. اختر ميزانية أعلى.', 'The budget is below what Google takes for these dates. Choose a higher budget.'],
  BUDGET_BELOW_MINIMUM: () => ['الميزانية أقل من الحد الأدنى لدى Google. ارفعها ثم أعد المحاولة.', 'The budget is below Google’s minimum. Raise it and try again.'],
  DURATION_TOO_LONG_FOR_TOTAL_BUDGET: () => ['مع الميزانية الكاملة تقبل Google حملة مدتها 90 يوماً على الأكثر. اختر مدة أقصر.', 'With a total budget, Google takes a campaign of at most 90 days. Choose a shorter schedule.'],
  CANNOT_SET_DATE_TO_PAST: () => ['تاريخ البداية في الماضي. اختر بداية من اليوم أو بعده.', 'The start date is in the past. Choose a start of today or later.'],
  START_DATE_AFTER_END_DATE: () => ['تاريخ البداية بعد تاريخ النهاية.', 'The start date is after the end date.'],
  DATE_RANGE_ERROR_START_TIME_MUST_BE_THE_START_OF_A_DAY: () => ['تعمل حملات Google أياماً كاملة: تبدأ عند 12:00 ص بتوقيت الرياض.', 'Google runs campaigns in whole days: the start must be 12:00 am Riyadh time.'],
  DATE_RANGE_ERROR_END_TIME_MUST_BE_THE_END_OF_A_DAY: () => ['تعمل حملات Google أياماً كاملة: تنتهي في آخر اليوم بتوقيت الرياض.', 'Google runs campaigns in whole days: the end must be the end of a day, Riyadh time.'],
  AFTER_MAXIMUM_ALLOWABLE_DATE: () => ['أحد التاريخين بعيد جداً في المستقبل بالنسبة إلى Google.', 'One of the dates is too far ahead for Google.'],
  LATER_THAN_MAXIMUM_DATE: () => ['أحد التاريخين بعيد جداً في المستقبل بالنسبة إلى Google.', 'One of the dates is too far ahead for Google.'],
  EARLIER_THAN_MINIMUM_DATE: () => ['أحد التاريخين مبكر جداً بالنسبة إلى Google.', 'One of the dates is too early for Google.'],
  DUPLICATE_CAMPAIGN_NAME: () => ['في حساب Google Ads حملة بالاسم نفسه. استخدم حملة وصل باسم مختلف.', 'The Google Ads account already has a campaign with this name. Use a Wassel campaign with a different name.'],
  CAMPAIGN_BUDGET_PERIOD_NOT_AVAILABLE: () => ['لا يتيح Google لحساب Google Ads هذا الميزانية الكاملة بعد.', 'Google doesn’t offer total budgets to this Google Ads account yet.'],
  MONEY_AMOUNT_LESS_THAN_CURRENCY_MINIMUM_CPC: () => ['الميزانية أقل من أصغر مبلغ تقبله Google. ارفع الميزانية.', 'The budget is below the smallest amount Google takes. Raise the budget.'],
  POLICY_FINDING: ({ topics }) => [
    `لم تقبل سياسات Google الإعلانية نص الإعلان أو الكلمات المفتاحية أو صفحة الهبوط${topics ? ` (${topics})` : ''}. غيّر ما لم تقبله.`,
    `Google’s ad policies didn’t accept the ad text, keywords or landing page${topics ? ` (${topics})` : ''}. Change what it didn’t accept.`,
  ],
};

/**
 * Google's reason in plain words where Wassel knows the error, and in Google's own words otherwise. The reason is the
 * one line the server keeps (googleRefusalReason): "CODE: message (extra) · CODE: message".
 */
export function googleReasonText(reason: string, ar: boolean): string {
  const said: string[] = [];
  const raw: string[] = [];
  // Repeats, the knock-on RESOURCE_NOT_FOUND errors of an atomic request, and a last part the 240-character cap cut
  // off are left out when Google gave another cause (rows kept before 7 Dec's clean-up on the server still have them).
  const all = [...new Set(reason.split(' · ').map(item => item.trim()).filter(Boolean))];
  const whole = all.filter(part => /^[A-Z][A-Z0-9_]{2,}:/.test(part) || all.length === 1);
  const own = whole.filter(part => !part.startsWith('RESOURCE_NOT_FOUND:'));
  for (const part of own.length ? own : whole.length ? whole : all) {
    const code = /^([A-Z][A-Z0-9_]{2,})(?::|$)/.exec(part)?.[1];
    const explain = code && Object.prototype.hasOwnProperty.call(GOOGLE_CODES, code) ? GOOGLE_CODES[code] : undefined;
    if (!explain) { raw.push(part); continue; }
    const minimum = /\(minimum total: (\d+(?:\.\d+)?)(?: ([A-Z]{3}))?\)/.exec(part);
    const topics = /\(policy: ([A-Za-z0-9_, ]+)\)/.exec(part)?.[1];
    const field = /\(field: ([a-z][a-z0-9_]*)\)/.exec(part)?.[1];
    const pair = explain({ minimum: minimum ? `${minimum[1]}${minimum[2] ? ` ${minimum[2]}` : ''}` : undefined, topics, field });
    const text = ar ? pair[0] : pair[1];
    if (!said.includes(text)) said.push(text);
  }
  // A code of capitals alone says nothing to a person: a plain sentence first, then Google's words and code for support.
  if (raw.length && raw.every(part => /^[A-Z][A-Z0-9_]{2,}:?$/.test(part))) {
    said.push(`${ar ? 'لم تقبل Google هذه الحملة. راجع الميزانية والتواريخ ونص الإعلان.' : 'Google didn’t accept this campaign. Check its budget, dates and ad text.'} (${raw.map(part => part.replace(/:$/, '')).join(' · ')})`);
  } else if (raw.length) said.push(`${ar ? 'سبب Google:' : 'Google’s reason:'} ${raw.join(' · ')}`);
  return said.join(' ');
}

/**
 * A refused create: what Google said, and that this Wassel campaign can't be sent again (its one create is used).
 * Without Google's words the refusal may have been Wassel's own check before sending, so it doesn't name Google.
 */
function createRefusedText(reason: unknown, ar: boolean): string {
  const after = ar ? 'لا يمكن إرسال حملة وصل هذه إلى Google مرة أخرى؛ للمحاولة من جديد أنشئ حملة وصل جديدة.'
    : 'This Wassel campaign can’t be sent to Google again; to try again, create a new Wassel campaign.';
  if (typeof reason === 'string' && reason.trim()) {
    return ar ? `رفضت Google هذه الحملة، ولم يُصرف أي مبلغ. ${googleReasonText(reason, ar)} ${after}`
      : `Google refused this campaign, and no money was spent. ${googleReasonText(reason, ar)} ${after}`;
  }
  return ar ? `لم تُنشأ الحملة، ولم يُصرف أي مبلغ. لم يُحفظ سبب لذلك. ${after}`
    : `The campaign was not created, and no money was spent. No reason was kept for it. ${after}`;
}

/** The note under a refused campaign in "Your Google campaigns". */
export function googleRefusedRowText(reason: string | null | undefined, ar: boolean): string {
  return typeof reason === 'string' && reason.trim() ? googleReasonText(reason, ar)
    : ar ? 'لم يُحفظ سبب لهذه الحملة.' : 'No reason was kept for this campaign.';
}

const GENERIC: Pair = ['لم يكتمل الإجراء. لم تُرسل وصل طلباً مكرراً؛ أعد المحاولة أو تواصل مع الدعم.', 'The action was not completed. Wassel did not send a duplicate request; try again or contact support.'];

/** The fields the Google routes can refuse, named as the forms label them. */
const REFUSED_FIELDS: Record<string, Pair> = {
  campaign_id: ['حملة وصل', 'Wassel campaign'],
  lifetime_budget: ['الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)'],
  start_date_time: ['البداية (بتوقيت الرياض)', 'Start (Riyadh time)'],
  end_date_time: ['النهاية (بتوقيت الرياض)', 'End (Riyadh time)'],
  keywords: ['الكلمات المفتاحية', 'Keywords'],
  headlines: ['العناوين', 'Headlines'],
  descriptions: ['الأوصاف', 'Descriptions'],
  final_url: ['رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)'],
};

export type GoogleRefusedField = 'campaign_id' | 'lifetime_budget' | 'start_date_time' | 'end_date_time' | 'keywords' | 'headlines' | 'descriptions' | 'final_url';

/** The field Wassel refused before sending anything to Google, when the refusal names one. */
export function googleRefusedField(error: unknown): GoogleRefusedField | null {
  if (!(error instanceof GoogleRequestError) || error.code !== 'invalid_request') return null;
  const field = error.details.field;
  return typeof field === 'string' && Object.prototype.hasOwnProperty.call(REFUSED_FIELDS, field) ? field as GoogleRefusedField : null;
}

/**
 * Google's whole-day rule for a total budget in words, or null when the days fit. The form checks it before sending,
 * and the create route refuses the same (rule 'total_budget_days'), so both say the same thing under End.
 */
export function googleTotalBudgetDaysText(days: number): Pair | null {
  const { min, max } = GOOGLE_TOTAL_BUDGET_DAYS;
  if (days < min) return [`مع الميزانية الكاملة تحتاج Google ${min} أيام كاملة على الأقل، من 12:00 ص إلى 12:00 ص بتوقيت الرياض. الأيام الكاملة هنا: ${days}.`,
    `With a total budget, Google needs at least ${min} whole days, from 12:00 am to 12:00 am Riyadh time. Whole days here: ${days}.`];
  if (days > max) return [`مع الميزانية الكاملة تقبل Google ${max} يوماً على الأكثر. الأيام الكاملة هنا: ${days}.`,
    `With a total budget, Google takes at most ${max} days. Whole days here: ${days}.`];
  return null;
}

/** The route's whole-day refusal in words, when the refusal is that one. */
function refusedDaysText(error: unknown): Pair | null {
  if (!(error instanceof GoogleRequestError) || error.details.rule !== 'total_budget_days') return null;
  const days = error.details.whole_days;
  return typeof days === 'number' && Number.isInteger(days) && days >= 0 ? googleTotalBudgetDaysText(days) : null;
}

/** The short note shown under a refused field: the whole-day rule when that is why, else a general note. */
export function googleRefusedFieldNote(error: unknown, ar: boolean): string {
  const days = refusedDaysText(error);
  if (days) return ar ? days[0] : days[1];
  return ar ? 'لم تقبل وصل هذا الحقل. راجعه ثم أعد المحاولة.' : 'Wassel didn’t accept this field. Check it and try again.';
}

export function googleAdsErrorText(error: unknown, ar: boolean): string {
  const field = googleRefusedField(error);
  const days = field ? refusedDaysText(error) : null;
  if (days) return ar ? `${days[0]} لم يُرسل شيء إلى Google.` : `${days[1]} Nothing was sent to Google.`;
  if (field) {
    const [arLabel, enLabel] = REFUSED_FIELDS[field]!;
    return ar
      ? `لم تقبل وصل هذا الحقل: ${arLabel}. راجعه ثم أعد المحاولة. لم يُرسل شيء إلى Google.`
      : `Wassel didn’t accept this field: ${enLabel}. Check it and try again. Nothing was sent to Google.`;
  }
  if (error instanceof GoogleRequestError && ['outside_spend', 'other_campaigns_running'].includes(error.code) && error.campaigns.length) {
    const names = error.campaigns.map(campaign => campaign.name).join(ar ? '، ' : ', ');
    const clearDates = [...new Set(error.campaigns.map(campaign => campaign.clears_on).filter((value): value is string => Boolean(value)))]
      .map(value => formatDate(value, new Date(), ar ? 'ar' : 'en')).join(ar ? '، ' : ', ');
    if (error.code === 'other_campaigns_running') return ar
      ? `تعمل حملات أخرى في حساب Google هذا: ${names}. أوقفها قبل جعل وصل الجهة الدافعة.`
      : `Other campaigns are running in this Google account: ${names}. Pause them before making Wassel the payer.`;
    return ar
      ? `يوجد إنفاق سابق على حملات خارج وصل: ${names}. لا يمكن التراجع عن الإنفاق السابق.${clearDates ? ` يزول هذا المنع في ${clearDates} عندما يخرج الإنفاق من نافذة 30 يوماً.` : ''}`
      : `There is past spend on campaigns outside Wassel: ${names}. Past spend cannot be undone.${clearDates ? ` This block clears on ${clearDates}, when that spend leaves the 30-day window.` : ''}`;
  }
  if (error instanceof GoogleRequestError && error.code === 'pause_unconfirmed' && error.campaigns.length) {
    const campaigns = error.campaigns.map(campaign => campaign.external_id ? `${campaign.name} (${campaign.external_id})` : campaign.name).join(ar ? '، ' : ', ');
    return ar
      ? `لم يتأكد إيقاف: ${campaigns}. بقي إيقاف الدفع مسجلاً؛ تحقق من هذه الحملات في Google قبل أي تشغيل آخر.`
      : `Pause was not confirmed for: ${campaigns}. The payment stop remains recorded; check these campaigns in Google before turning anything else on.`;
  }
  if (error instanceof GoogleRequestError && error.code === 'enable_refused' && error.holdKept) return ar
    ? 'رفضت Google تشغيل الحملة، لكن لم تتأكد وصل من إلغاء الحجز. الحجز باقٍ؛ راجع المحفظة قبل إعادة المحاولة.'
    : 'Google refused to turn on the campaign, but Wassel could not confirm releasing the hold. The hold remains; review the wallet before retrying.';
  if (error instanceof GoogleRequestError && error.code === 'edit_refused' && typeof error.details.google_reason === 'string' && error.details.google_reason) {
    // Plain words where Wassel knows Google's error, else Google's own words (English), so the person knows what to fix.
    return `${ar ? REFUSALS.edit_refused![0] : REFUSALS.edit_refused![1]} ${googleReasonText(error.details.google_reason, ar)}`;
  }
  if (error instanceof GoogleRequestError && error.code === 'create_refused') return createRefusedText(error.details.google_reason, ar);
  const pair = error instanceof GoogleRequestError && error.status === 403 ? REFUSALS.permission_required!
    : error instanceof GoogleRequestError && error.status === 401 ? REFUSALS.sign_in_required!
      : error instanceof GoogleRequestError ? REFUSALS[error.code] : undefined;
  return ar ? (pair ?? GENERIC)[0] : (pair ?? GENERIC)[1];
}

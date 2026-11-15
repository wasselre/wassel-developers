import type { PublishRouteReason, PublishRouteView, SocialPlatform } from './instagram';

/** Every platform the app can post to, in the order the publishing screen shows them (B1). */
export const PUBLISH_PLATFORMS: SocialPlatform[] = ['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x'];

const NAME: Record<SocialPlatform, [string, string]> = {
  instagram: ['إنستغرام', 'Instagram'], facebook: ['فيسبوك', 'Facebook'], tiktok: ['تيك توك', 'TikTok'],
  snapchat: ['سناب شات', 'Snapchat'], linkedin: ['لينكدإن', 'LinkedIn'], x: ['إكس', 'X'],
};
const name = (platform: SocialPlatform, ar: boolean) => NAME[platform][ar ? 0 : 1];

/** The Connected accounts page's line on how posts go out, without naming the partner service. */
export function accountsIntro(ar: boolean): string {
  return ar
    ? 'تنشر كل منصة عبر اتصال وصل المباشر بعد موافقتها عليه، وحتى ذلك الحين عبر خدمة شريكة. لكل منصة حساب واحد للشركة.'
    : "Each platform posts through Wassel's own connection once that platform approves it, and through a partner service until then. Each platform has one company account.";
}

/** The short badge for a platform's route. Clients never see the partner service's name. */
export function routeBadge(route: PublishRouteView['route'], ar: boolean): string {
  if (route === 'in_house') return ar ? 'اتصال وصل' : "Wassel's connection";
  if (route === 'bundle') return ar ? 'خدمة شريكة' : 'Partner service';
  return ar ? 'غير متاح' : 'Unavailable';
}

/** The route a platform's posts take, in plain words. */
export function routeText(platform: SocialPlatform, route: PublishRouteView['route'], ar: boolean): string {
  const n = name(platform, ar);
  if (route === 'in_house') return ar ? 'ينشر عبر اتصال وصل المباشر.' : "Posts through Wassel's own connection.";
  if (route === 'bundle') return ar ? `ينشر عبر خدمة شريكة حتى توافق ${n} على اتصال وصل المباشر.` : `Posts through a partner service until ${n} approves Wassel's own connection.`;
  return ar ? 'غير متاح الآن.' : 'Not available now.';
}

/** Why a platform cannot be posted to, in plain words (Arabic and English). */
export function routeReasonText(platform: SocialPlatform, reason: PublishRouteReason | string | null | undefined, ar: boolean): string {
  const n = name(platform, ar);
  switch (reason) {
    case 'publishing_off': return ar ? 'النشر التلقائي غير مفعّل لهذه الشركة.' : 'Automatic publishing is not switched on for this company.';
    case 'connect_account': return ar ? `اربط حساب ${n} للشركة من صفحة الحسابات المتصلة.` : `Connect the company's ${n} account in Connections.`;
    case 'several_accounts': return platform === 'instagram' || platform === 'facebook'
      ? (ar ? 'اختر صفحة فيسبوك وحساب إنستغرام المستخدمَين من صفحة الحسابات المتصلة.' : 'Choose which Facebook Page and Instagram account to use, in Connections.')
      : (ar ? `أكثر من حساب ${n} مربوط. أبقِ حسابًا واحدًا للنشر من صفحة الحسابات المتصلة.` : `More than one ${n} account is connected. Keep one for publishing, in Connections.`);
    case 'in_house_blocked': return ar ? `اتصال وصل المباشر مع ${n} لم يكتمل بعد.` : `Wassel's own ${n} connection is not finished yet.`;
    case 'bridge_account_missing': return ar ? `يحتاج دعم وصل إلى إعادة ربط حساب ${n} للشركة. تواصل مع الدعم.` : `Wassel support needs to reconnect the company's ${n} account. Contact support.`;
    case 'bridge_unreachable': return ar ? 'الخدمة الشريكة لم ترد. حاول بعد قليل.' : 'The partner service did not answer. Try again shortly.';
    case 'reconnect_meta': return ar ? 'أعد ربط صفحة فيسبوك أو حساب إنستغرام المختار من صفحة الحسابات المتصلة.' : 'Reconnect the chosen Facebook Page or Instagram account, in Connections.';
    case 'unknown': return ar ? 'تعذرت قراءة حالة النشر. حاول مرة أخرى.' : 'Could not read the publishing status. Try again.';
    case 'reconnect_tiktok': return ar ? 'أعد ربط حساب تيك توك من صفحة الحسابات المتصلة.' : 'Reconnect the TikTok account in Connections.';
    case 'tiktok_choices_missing': return ar ? 'لا توجد خيارات نشر محفوظة لهذا المنشور. أعد جدولته واملأ خيارات تيك توك.' : 'This TikTok post has no saved posting choices. Reschedule it and fill in the TikTok posting choices.';
    case 'tiktok_choices_unconfirmed': return ar ? 'أكّد خيارات نشر تيك توك المحفوظة قبل الإرسال.' : 'Confirm the saved TikTok posting choices before sending.';
    default: return ar ? `بانتظار موافقة ${n} على اتصال وصل المباشر.` : `Waiting for ${n} to approve Wassel's own connection.`;
  }
}

/**
 * Each platform's route as the screen uses it. When the server has not said (no answer, older
 * server), every platform is closed with 'unknown' when there was an error, else 'publishing_off'.
 * The in-house TikTok route needs its connection to read the posting options.
 */
export function routesFor(routes: PublishRouteView[] | undefined, failed = false): PublishRouteView[] {
  return PUBLISH_PLATFORMS.map(platform => {
    const found = routes?.find(r => r.platform === platform);
    if (!found) return { platform, route: null, reason: failed ? 'unknown' : 'publishing_off', inHouseOn: false, bridgeOn: false, handle: null, accountId: null };
    if (found.platform === 'tiktok' && found.route === 'in_house' && !found.connectionId) return { ...found, route: null, reason: 'reconnect_tiktok' };
    return found;
  });
}

/** An error from the publishing service in the reader's language, from its reason when it has one. */
export function publishErrorText(e: unknown, platform: SocialPlatform, ar: boolean): string | null {
  const reason = (e as { reason?: unknown } | null)?.reason;
  return typeof reason === 'string' ? routeReasonText(platform, reason, ar) : null;
}

/** The saved TikTok choices of a held post, in words, for the releaser to re-confirm. */
export function tiktokChoicesText(settings: Record<string, unknown>, ar: boolean): string[] {
  const audience: Record<string, [string, string]> = {
    PUBLIC_TO_EVERYONE: ['الجميع', 'Everyone'], FOLLOWER_OF_CREATOR: ['متابعو الحساب', 'Followers'],
    MUTUAL_FOLLOW_FRIENDS: ['الأصدقاء المشتركون', 'Mutual friends'], SELF_ONLY: ['أنا فقط', 'Only me'],
  };
  const yes = (v: unknown) => (v === true ? (ar ? 'مسموح' : 'allowed') : (ar ? 'غير مسموح' : 'off'));
  const who = audience[String(settings.privacy_level)];
  const lines = [
    `${ar ? 'من يمكنه المشاهدة' : 'Who can watch'}: ${who ? who[ar ? 0 : 1] : '-'}`,
    `${ar ? 'التعليقات' : 'Comments'}: ${yes(settings.allow_comment)} · ${ar ? 'الدويت' : 'Duet'}: ${yes(settings.allow_duet)} · ${ar ? 'الستيتش' : 'Stitch'}: ${yes(settings.allow_stitch)}`,
  ];
  if (settings.commercial_content === true) {
    lines.push(`${ar ? 'محتوى تجاري' : 'Commercial content'}: ${[
      settings.brand_organic_toggle === true ? (ar ? 'علامتك' : 'Your brand') : null,
      settings.brand_content_toggle === true ? (ar ? 'محتوى بمقابل' : 'Branded content') : null,
    ].filter(Boolean).join(' · ')}`);
  } else lines.push(ar ? 'لا إفصاح عن محتوى تجاري' : 'No commercial content disclosed');
  return lines;
}

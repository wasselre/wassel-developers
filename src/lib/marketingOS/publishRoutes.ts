import type { PublishRouteReason, PublishRouteView, SocialPlatform } from './instagram';

/** Every platform the app can post to, in the order the publishing screen shows them (B1). */
export const PUBLISH_PLATFORMS: SocialPlatform[] = ['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x'];

const NAME: Record<SocialPlatform, [string, string]> = {
  instagram: ['إنستغرام', 'Instagram'], facebook: ['فيسبوك', 'Facebook'], tiktok: ['تيك توك', 'TikTok'],
  snapchat: ['سناب شات', 'Snapchat'], linkedin: ['لينكدإن', 'LinkedIn'], x: ['إكس', 'X'],
};
const name = (platform: SocialPlatform, ar: boolean) => NAME[platform][ar ? 0 : 1];

/** The route a platform's posts take, in plain words. */
export function routeText(route: PublishRouteView['route'], ar: boolean): string {
  if (route === 'in_house') return ar ? 'عبر اتصال وصل المباشر' : "Through Wassel's own connection";
  if (route === 'bundle') return ar ? 'عبر خدمة النشر المؤقتة (bundle.social)' : 'Through the bridge service (bundle.social)';
  return ar ? 'غير متاح الآن' : 'Not available now';
}

/** Why a platform cannot be posted to, in plain words. */
export function routeReasonText(platform: SocialPlatform, reason: PublishRouteReason | null, ar: boolean): string {
  const n = name(platform, ar);
  switch (reason) {
    case 'publishing_off': return ar ? 'النشر التلقائي غير مفعّل لهذه الشركة.' : 'Automatic publishing is not switched on for this company.';
    case 'connect_account': return ar ? `اربط حساب ${n} للشركة من صفحة الحسابات.` : `Connect the company's ${n} account in Connections.`;
    case 'several_accounts': return ar ? `أكثر من حساب ${n} مربوط. أبقِ حسابًا واحدًا للنشر.` : `More than one ${n} account is connected. Keep one for publishing.`;
    case 'in_house_blocked': return ar ? `ربط وصل المباشر مع ${n} لم يكتمل بعد، وخدمة النشر المؤقتة غير مهيأة له.` : `Wassel's own ${n} sign-in is not finished yet, and the bridge is not set up for ${n}.`;
    case 'bridge_account_missing': return ar ? `حساب ${n} غير مربوط في خدمة النشر المؤقتة.` : `The company's ${n} account is not connected in the bridge service.`;
    case 'bridge_unreachable': return ar ? 'خدمة النشر المؤقتة لم ترد. حاول بعد قليل.' : 'The bridge service did not answer. Try again shortly.';
    default: return ar ? `بانتظار موافقة ${n} على اتصال وصل المباشر، وخدمة النشر المؤقتة غير مهيأة له.` : `Waiting for ${n} to approve Wassel's own connection, and the bridge is not set up for it.`;
  }
}

/** Each platform's route, with a closed one when the server has not said (older server or no answer). */
export function routesFor(routes: PublishRouteView[] | undefined): PublishRouteView[] {
  return PUBLISH_PLATFORMS.map(platform => routes?.find(r => r.platform === platform) ?? {
    platform, route: null, reason: 'publishing_off', inHouseOn: false, bridgeOn: false, handle: null, accountId: null,
  });
}

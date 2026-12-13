/** Each platform's own app around the same sample posts (marketing-ui-preview.html#/platforms), for review. `?app=tiktok` shows one. */
import type { ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { platformName, type PlatformKey } from '@/components/ui/standard/PlatformMark';
import { PostPreview, type PostPreviewProps, type PreviewMedia } from '@/components/ui/standard/PostPreview';
import { picture } from './base';
import reel from './media/sample-reel.mp4';

const APPS: PlatformKey[] = ['tiktok', 'facebook', 'snapchat', 'linkedin', 'x', 'youtube', 'google_ads'];

export function PlatformsPage() {
  const language = useStandardLanguage(), ar = language === 'ar';
  const [params] = useSearchParams();
  const only = params.get('app'), size = params.get('size') === 'large' ? 'large' : 'medium';
  const t = (a: string, e: string) => (ar ? a : e);
  const account = { name: t('واحة هومز', 'Waha Homes'), handle: 'waha.homes', place: t('الرياض، المملكة العربية السعودية', 'Riyadh, Saudi Arabia') };
  const long = { name: t('شركة واحة هومز للتطوير العقاري وإدارة الأملاك المحدودة', 'Waha Homes Real Estate Development and Property Management Company') };
  const image = (seed: number, ratio: Parameters<typeof picture>[1], words = ''): PreviewMedia => ({ type: 'image', url: picture(seed, ratio, words), alt: t('واجهة المشروع', 'The project’s front') });
  const caption = t('ثلاث غرف نوم وصالة تفتح على الحديقة. اطلب المخطط اليوم. #الرياض', 'Three bedrooms and a living room that opens to the garden. Ask for the plan today. #Riyadh');
  const longCaption = `${caption} ${t('الحي هادئ وقريب من المدارس والحدائق، والتسليم خلال هذا العام. زيارات المشروع مفتوحة كل يوم من الرابعة عصراً حتى التاسعة مساءً، ويمكنك حجز موعدك من هنا.', 'The neighbourhood is quiet, close to schools and parks, and homes are handed over this year. Visits are open every day from four to nine in the evening, and you can book yours here.')}`;
  const start = t('بيتك يبدأ هنا', 'Your home starts here'), open = t('يوم الزيارات', 'Open day');
  const offer = { sponsored: true, headline: t('شقق تبدأ من 640,000 ريال', 'Homes from 640,000 SAR'), cta: t('اطلب التفاصيل', 'Ask for details') };
  const samples: Array<[string, Omit<PostPreviewProps, 'platform'>]> = [
    ['reel', { kind: 'reel', account, media: [image(5, '9:16', t('جولة في البيت', 'A walk through'))], caption }],
    ['video', { kind: 'reel', account, ...offer, caption, mediaSlot: <video src={reel} poster={picture(5, '9:16')} controls muted playsInline preload="metadata" /> }],
    ['video-4x5', { kind: 'reel', format: '4:5', account, ...offer, caption, mediaSlot: <video src={reel} poster={picture(0, '4:5', start)} controls muted playsInline preload="none" /> }],
    ['video-wide', { kind: 'reel', format: '16:9', account, caption, mediaSlot: <video src={reel} poster={picture(3, '16:9', start)} controls muted playsInline preload="none" /> }],
    ['feed', { kind: 'feed', account, media: [image(0, '4:5', start), image(1, '4:5'), image(2, '4:5')], caption }],
    ['ad-1x1', { kind: 'ad', format: '1:1', account, ...offer, media: [image(3, '1:1', start), image(4, '1:1'), image(6, '1:1')], caption }],
    ['ad-4x5', { kind: 'ad', format: '4:5', account, ...offer, media: [image(0, '4:5', start)], caption }],
    ['ad-wide', { kind: 'ad', format: '1.91:1', account, ...offer, media: [image(3, '1.91:1', start)], caption }],
    ['ad-9x16', { kind: 'ad', format: '9:16', account, ...offer, media: [image(1, '9:16', open)] }],
    ['story', { kind: 'story', account, media: [image(1, '9:16', open), image(5, '9:16')], caption: t('نراكم الخميس.', 'See you on Thursday.') }],
    ['numbers', { kind: 'feed', format: '16:9', account: long, media: [image(3, '16:9', start)], caption: longCaption, stats: { likes: 12480, comments: 86, reposts: 41, shares: 230, saves: 512, views: 98400 } }],
    ['tall', { kind: 'feed', format: '9:16', account, media: [image(5, '9:16', t('جولة في البيت', 'A walk through'))], caption: longCaption, stats: { likes: 7 } }],
    ['empty', { kind: 'feed', account: long, headline: t('ثلاث غرف تطل على الحديقة', 'Three rooms over the garden'), caption }],
    ['empty-reel', { kind: 'reel', account: long, headline: t('ثلاث غرف تطل على الحديقة', 'Three rooms over the garden'), caption: longCaption, emptyText: t('لا فيديو بعد', 'No video yet') }],
    ['reel-pictures', { kind: 'reel', account: long, media: [image(5, '9:16', start), image(1, '9:16')], caption: longCaption, stats: { likes: 12480, comments: 86, reposts: 41, shares: 230, saves: 512, views: 98400 } }],
  ];
  const label = t('كيف سيظهر المنشور', 'How the post will look');
  const card = (key: string, post: ReactElement, device: 'phone' | 'laptop') => <div key={key} data-sample={`${key}-${device}`} className="rounded-2xl border border-[rgba(107,66,38,0.2)] bg-white p-4"><DevicePreview label={label} device={device} size={size} caption={null}>{post}</DevicePreview></div>;
  return (
    <div className="grid gap-8 py-2">
      <h1 className="font-tajawal text-[28px] font-bold">{t('كل منصة كما تظهر', 'Each platform as it looks')}</h1>
      {APPS.filter((app) => !only || app === only).map((app) => (
        <section key={app} className="grid gap-4">
          <h2 className="font-tajawal text-xl font-bold">{platformName(app, language)}</h2>
          <div className="grid gap-4 md:grid-cols-3">{samples.map(([key, post]) => card(`${app}-${key}`, <PostPreview platform={app} {...post} />, 'phone'))}</div>
          <div className="grid gap-4 md:grid-cols-2">{samples.map(([key, post]) => card(`${app}-${key}`, <PostPreview platform={app} {...post} />, 'laptop'))}</div>
        </section>
      ))}
    </div>
  );
}

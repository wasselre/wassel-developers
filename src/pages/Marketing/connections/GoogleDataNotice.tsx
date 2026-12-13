import { PlatformMark } from '@/components/ui/standard/PlatformMark';
import './connections.css';

/** The notice's id, on whichever place shows it: Google's Connect button points to it (aria-describedby). */
export const GOOGLE_DATA_USE_ID = 'google-ads-data-use';

/**
 * Google's data notice and its privacy link, word for word as Google approved them. Always visible and exactly once on
 * the page while Google is on, never behind Details or ⓘ: in Google's card above its button while any Google sign-in is
 * offered (googleSignInOffered, model.ts), else as the line under that row of cards (CEO, 13 Dec 2026).
 */
export function GoogleDataNotice({ ar }: { ar: boolean }) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  return <>
    <p id={GOOGLE_DATA_USE_ID}>{text(
        'تستخدم وصل تسجيل الدخول بحساب Google للعثور على حسابات Google Ads التي يمكنك الوصول إليها. تحفظ وصل تفاصيل الحساب ورموز الوصول المشفّرة في مساحة شركتك. عند تفعيل أدوات الحملات، ترسل وصل تعديلات حملاتك إلى Google وتعرض بيانات الأداء في تقارير مساحة شركتك.',
        'Wassel uses Google sign-in to find the Google Ads accounts you can access. Wassel stores account details and encrypted access credentials in your company workspace. With campaign tools enabled, Wassel sends your campaign changes to Google and displays performance data in your workspace reports.',
      )}</p>
    <a href="https://wassel.re/privacy" target="_blank" rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center font-semibold text-chocolate standard-link">
      {text('سياسة الخصوصية لبيانات Google Ads', 'Privacy policy for Google Ads data')}
    </a>
  </>;
}

/** The notice as its own item of the cards' grid, full width under Google's row; comes right after Google's card. */
export function GoogleDataNoticeLine({ ar }: { ar: boolean }) {
  const name = ar ? 'إعلانات جوجل' : 'Google Ads';
  return <div role="listitem" className="connections-google-line" aria-label={name}>
    <PlatformMark platform="google_ads" size={32} />
    <div className="connections-google-line__text">
      <strong>{name}</strong>
      <GoogleDataNotice ar={ar} />
    </div>
  </div>;
}

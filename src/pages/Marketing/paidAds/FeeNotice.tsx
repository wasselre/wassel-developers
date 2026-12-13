import { useCallback, useEffect, useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import type { AdFeeRoute } from '@/lib/isolation/adsFeeNotice';
import { serviceOn } from '@/lib/services';
import { googleAdsApi, type GoogleAdsApi, type GoogleFeeNotice } from '@/lib/googleAds/client';
import { googleAdsErrorText } from '@/lib/googleAds/errors';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import { formats } from '../StudioMetaNumbers';

export default function FeeNotice({ route, onAccepted, api = googleAdsApi, main = true }: {
  route: AdFeeRoute;
  onAccepted?: (notice: GoogleFeeNotice) => void;
  api?: Pick<GoogleAdsApi, 'feeNotice' | 'acceptFeeNotice'>;
  /** Off where the page has its own main button (P1.2): the Campaigns list. */
  main?: boolean;
}) {
  const s = useStudio();
  const enabled = serviceOn('/api/ads-fee-notice');
  const canAccept = useHas('marketing', 'ads.fee_notice_accept');
  const [notice, setNotice] = useState<GoogleFeeNotice | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setNotice(await api.feeNotice(route));
      setError(null);
    } catch (cause) { setError(cause); }
  }, [api, route]);

  useEffect(() => {
    if (!enabled) { setNotice(null); return; }
    void load();
  }, [enabled, load]);

  async function accept() {
    if (!notice) return;
    setBusy(true);
    setError(null);
    try {
      const accepted = await api.acceptFeeNotice(route, notice.version, notice.fee_pct);
      setNotice(accepted);
      onAccepted?.(accepted);
    } catch (cause) {
      setError(cause);
      if (cause instanceof Error && cause.message === 'fee_changed') await load();
    } finally { setBusy(false); }
  }

  if (!enabled) return null;
  if (!notice && !error) return <div className="app-loading" role="status">{s.text('جارٍ قراءة رسوم وصل…', "Reading Wassel's fee…")}</div>;
  if (!notice) return <>
    <ErrorNotice error={googleAdsErrorText(error, s.ar)} />
    <button className="app-btn" onClick={() => void load()}>{s.text('إعادة المحاولة', 'Retry')}</button>
  </>;

  const fee = formats(s.ar, 'SAR').d(notice.fee_pct);
  // One notice for every route where the platform bills us; only the platform's name and payer role change.
  const linkedin = route === 'linkedin';
  const platformAr = route === 'tiktok' ? 'تيك توك' : route === 'snapchat' ? 'سناب شات' : route === 'x' ? 'X' : linkedin ? 'لينكدإن' : 'Google';
  const platformEn = route === 'tiktok' ? 'TikTok' : route === 'snapchat' ? 'Snapchat' : route === 'x' ? 'X' : linkedin ? 'LinkedIn' : 'Google';
  // No fee for now (owner): the notice then says only who pays, with no fee line.
  const noFee = notice.fee_pct === 0;
  const date = notice.accepted_at?.slice(0, 10) ?? '—';
  const name = notice.accepted_by_name ?? s.text('عضو الفريق', 'A team member');
  let termsLabel = '';
  try { const url = new URL(notice.terms_url); termsLabel = `${url.host}${url.pathname}`; } catch { termsLabel = ''; }
  return <section className="pa-local cl-part google-fee-notice" aria-labelledby={`fee-notice-${route}`}>
    <h3 id={`fee-notice-${route}`}>{s.text('رسوم وصل على الإعلانات التي تدفعها وصل', "Wassel's fee for ads Wassel pays for")}</h3>
    <ul className="google-fee-terms">
      <li>{noFee
        ? s.text(`${linkedin ? 'يحاسب' : 'تحاسب'} ${platformAr} وصل على إعلاناتك، وتخصم وصل من محفظتك تكلفة ${platformAr} الفعلية فقط.`, `${platformEn} charges Wassel for your ads. Wassel charges your wallet only the actual ${platformEn} cost.`)
        : s.text(`${linkedin ? 'يحاسب' : 'تحاسب'} ${platformAr} وصل على إعلاناتك، وتخصم وصل من محفظتك تكلفة ${platformAr} الفعلية مضافاً إليها رسوم خدمة وصل بنسبة ${fee}%.`, `${platformEn} charges Wassel for your ads. Wassel charges your wallet the actual ${platformEn} cost plus Wassel's service fee of ${fee}%.`)}</li>
      <li>{linkedin
        ? s.text('تصبح وصل مسؤولة الفوترة والجهة الدافعة لحساب إعلانات لينكدإن كاملاً. الحملات خارج وصل غير مسموحة وتُوقف إذا وُجدت.', 'Wassel becomes billing admin and the payer for the whole LinkedIn ad account. Campaigns outside Wassel are not allowed and are paused if found.')
        : s.text(`تصبح وصل الجهة الدافعة لحساب ${route === 'google_ads' ? 'Google Ads' : platformAr} كاملاً. الحملات خارج وصل غير مسموحة وتُوقف إذا وُجدت.`, `Wassel becomes the payer for the whole ${route === 'google_ads' ? 'Google Ads' : platformEn} account. Campaigns outside Wassel are not allowed and are paused if found.`)}</li>
      <li>{noFee
        ? s.text('قبل تشغيل الحملة تحجز وصل من محفظتك ميزانيتها كاملة.', 'Before a campaign turns on, Wassel holds its full budget from your wallet.')
        : s.text(`قبل تشغيل الحملة تحجز وصل من محفظتك ميزانيتها كاملة مضافاً إليها ${fee}%.`, `Before a campaign turns on, Wassel holds its full budget plus ${fee}% from your wallet.`)}</li>
      <li>{s.text('تبقى ميزانية الحملة المتوقفة محجوزة حتى التسوية أو تاريخ انتهائها.', 'A paused campaign stays held until settlement or its end date.')}</li>
      <li>{noFee
        ? s.text(`تسوّي وصل على التكلفة التي ${linkedin ? 'يبلغ' : 'تبلغ'} عنها ${platformAr}؛ كل يوم تخصم ما أُنفق فعلاً فقط.`, `Wassel settles on ${platformEn}'s reported cost: each day it charges only actual spend.`)
        : s.text(`تسوّي وصل الرسوم على التكلفة التي ${linkedin ? 'يبلغ' : 'تبلغ'} عنها ${platformAr}؛ كل يوم تخصم ما أُنفق فعلاً مضافاً إليه ${fee}% فقط.`, `Wassel settles on ${platformEn}'s reported cost: each day it charges only actual spend plus ${fee}%.`)}</li>
      <li>{s.text('عند انتهاء الحملة يعود كل ما لم يُنفق إلى محفظتك، ويعيد إنهاء الحملة مبكراً المبلغ غير المستخدم أيضاً.', 'When the campaign ends, everything not spent returns to your wallet. Ending a campaign early also returns the unused amount.')}</li>
      <li>{s.text('لا تشمل المبالغ ضريبة القيمة المضافة؛ تُضاف حسب شروط وصل', "Amounts exclude VAT, which is added per Wassel's terms.")}</li>
      {!noFee && <li>{s.text(`يعرض كشفك الشهري تكلفة ${platformAr} ورسوم وصل في سطرين منفصلين.`, `Your monthly statement shows ${platformEn}’s cost and Wassel's fee as separate lines.`)}</li>}
    </ul>
    {termsLabel && <p><a href={notice.terms_url} target="_blank" rel="noopener noreferrer">{s.text(`الشروط الكاملة: ${termsLabel}`, `Full terms: ${termsLabel}`)}</a></p>}
    <ErrorNotice error={error ? googleAdsErrorText(error, s.ar) : null} />
    {notice.accepted
      ? <p className="app-notice" role="status">{s.text(`وافق عليه ${name} بتاريخ ${date}`, `Accepted by ${name} on ${date}`)}</p>
      : <>
        <button className={main ? 'app-btn primary' : 'app-btn'} disabled={busy || !canAccept} onClick={() => void accept()}>{busy ? s.text('جارٍ الحفظ…', 'Saving…') : s.text('أوافق على رسوم وصل', "Accept Wassel's fee")}</button>
        {!canAccept && <p className="app-muted">{s.text('الموافقة تحتاج صلاحية قبول إشعار الرسوم في دورك.', 'Accepting needs the fee-notice acceptance permission in your role.')}</p>}
      </>}
  </section>;
}

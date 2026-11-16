import { useCallback, useEffect, useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import type { AdFeeRoute } from '@/lib/isolation/adsFeeNotice';
import { serviceOn } from '@/lib/services';
import { googleAdsApi, type GoogleAdsApi, type GoogleFeeNotice } from '@/lib/googleAds/client';
import { googleAdsErrorText } from '@/lib/googleAds/errors';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import { formats } from '../StudioMetaNumbers';

export default function FeeNotice({ route, onAccepted, api = googleAdsApi }: {
  route: AdFeeRoute;
  onAccepted?: (notice: GoogleFeeNotice) => void;
  api?: Pick<GoogleAdsApi, 'feeNotice' | 'acceptFeeNotice'>;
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
  if (!notice) return <ErrorNotice error={googleAdsErrorText(error, s.ar)} />;

  const fee = formats(s.ar, 'SAR').d(notice.fee_pct);
  const date = notice.accepted_at?.slice(0, 10) ?? '—';
  const name = notice.accepted_by_name ?? s.text('عضو الفريق', 'A team member');
  return <section className="pa-local google-fee-notice" aria-labelledby={`fee-notice-${route}`}>
    <h3 id={`fee-notice-${route}`}>{s.text('رسوم وصل على الإعلانات التي تدفعها وصل', "Wassel's fee for ads Wassel pays for")}</h3>
    <ul>
      <li>{s.text(`تحاسب Google وصل على إعلاناتك، وتخصم وصل من محفظتك تكلفة Google الفعلية مضافاً إليها رسوم خدمة وصل بنسبة ${fee}%.`, `Google charges Wassel for your ads. Wassel charges your wallet the actual Google cost plus Wassel's service fee of ${fee}%.`)}</li>
      <li>{s.text(`قبل تشغيل الحملة تحجز وصل من محفظتك ميزانيتها كاملة مضافاً إليها ${fee}%.`, `Before a campaign turns on, Wassel holds its full budget plus ${fee}% from your wallet.`)}</li>
      <li>{s.text(`كل يوم تخصم وصل ما أنفقته Google فعلاً مضافاً إليه ${fee}% فقط، وعند انتهاء الحملة يعود كل ما لم يُنفق إلى محفظتك.`, `Each day Wassel charges only what Google actually spent plus ${fee}%; when the campaign ends, everything not spent is returned to your wallet.`)}</li>
      <li>{s.text('يعرض كشفك الشهري تكلفة Google ورسوم وصل في سطرين منفصلين.', "Your monthly statement shows Google’s cost and Wassel's fee as separate lines.")}</li>
    </ul>
    <p><a href={notice.terms_url} target="_blank" rel="noopener noreferrer">{s.text('الشروط الكاملة: wassel.re/terms', 'Full terms: wassel.re/terms')}</a></p>
    <ErrorNotice error={error ? googleAdsErrorText(error, s.ar) : null} />
    {notice.accepted
      ? <p className="app-notice" role="status">{s.text(`وافق عليه ${name} بتاريخ ${date}`, `Accepted by ${name} on ${date}`)}</p>
      : <>
        <button className="app-btn primary" disabled={busy || !canAccept} onClick={() => void accept()}>{busy ? s.text('جارٍ الحفظ…', 'Saving…') : s.text('أوافق', 'I accept')}</button>
        {!canAccept && <p className="app-muted">{s.text('الموافقة تحتاج صلاحية قبول إشعار الرسوم في دورك.', 'Accepting needs the fee-notice acceptance permission in your role.')}</p>}
      </>}
  </section>;
}

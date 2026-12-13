import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { metaCampaignRequest } from '@/lib/metaConnection/client';
import type { MetaCampaignDraft } from '@/lib/metaConnection/drafts';
import { dateText, useStudio, Status } from './StudioWorkspace';
import './campaignPage.css';

/**
 * `onCreated` hears whether the paused campaign is created in Meta, once each check settles, with the campaign it is about.
 * `note` is one line the card always says at its foot.
 */
export function StudioMetaCampaign({ campaignId, onCreated, note }: { campaignId: string; onCreated?: (created: boolean, campaignId: string) => void; note?: ReactNode }) {
  const s = useStudio();
  const [draft, setDraft] = useState<MetaCampaignDraft | null>(null);
  const [busy, setBusy] = useState(true);
  const report = useRef(onCreated);
  report.current = onCreated;
  // The answer names its own campaign, so a slow answer never lands on another campaign's label.
  useEffect(() => { if (!busy) report.current?.(draft?.state === 'created', draft?.campaignId ?? campaignId); }, [busy, draft, campaignId]);
  const [review, setReview] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { let live = true; setBusy(true); setDraft(null); setError('');
    void metaCampaignRequest(campaignId).then(result => { if (live) setDraft(result); }).catch(() => { if (live) setError(s.text('تعذر تحميل حالة Meta. أعد الفحص قبل الإنشاء.', 'Meta status could not be loaded. Recheck before creating.')); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; }; }, [campaignId]);
  async function act(action?: 'create_paused' | 'retry_paused' | 'recheck') {
    setBusy(true); setError(''); setReview(false);
    try { setDraft(await metaCampaignRequest(campaignId, action)); if (action) await s.reload(); }
    catch (e) { setError(e instanceof Error ? e.message : s.text('تعذر تأكيد النتيجة. أعد الفحص.', 'Outcome unconfirmed. Recheck.')); setDraft(null); }
    finally { setBusy(false); }
  }
  const created = draft?.state === 'created';
  const unknown = ['attempted', 'uncertain'].includes(draft?.state ?? '');
  return <section className="campaign-card" aria-label="Meta campaign draft">
    <div className="campaign-card__head"><h3>{s.text('الحملة في Meta', 'Campaign in Meta')}</h3>
      <Status tone={created ? 'success' : 'attention'}>{busy ? s.text('جارٍ الفحص', 'Checking') : created ? s.text('أُنشئت · متوقفة', 'Created · paused') : unknown ? s.text('تحتاج تأكيد النتيجة', 'Confirmation needed') : s.text('لم تُنشأ بعد', 'Not created')}</Status>
    </div>
    <p className="campaign-card__text">{s.text('أنشئ الحملة العقارية متوقفة، ثم جهّز مجموعاتها وتصاميمها وإعلاناتها في القسم التالي. يبقى الإنفاق غير مفعّل.', 'Create the paused housing campaign, then prepare its ad sets, creatives and ads below. Spending remains disabled.')}</p>
    {unknown && <p className="campaign-line" role="status">{s.text('قد يكون الطلب وصل إلى Meta. أعد التحقق من النتيجة؛ لن يُرسل طلب إنشاء آخر.', 'Meta may have received the request. Recheck its result; another create request will not be sent.')}</p>}
    {draft?.state === 'rejected' && <p className="campaign-line campaign-line--danger" role="alert">{s.text('رفضت Meta الإنشاء. راجع صلاحيات الحساب وإعداداته قبل إعادة المحاولة.', 'Meta rejected creation. Review account permissions and settings before retrying.')} {draft.reason}</p>}
    {error && <p className="campaign-line campaign-line--danger" role="alert">{error}</p>}
    {review ? <div className="campaign-confirm">
      <p>{s.text('سيُرسل اسم الحملة وهدفها إلى حساب الإعلانات المربوط بالحالة PAUSED، دون ميزانية أو إعلانات. لن يبدأ أي إنفاق.', 'The campaign name and objective will be sent to the connected ad account with PAUSED status, without a budget or ads. Spending will not begin.')}</p>
      <div className="campaign-actions">
        <Button disabled={busy} onClick={() => void act(draft?.state === 'rejected' ? 'retry_paused' : 'create_paused')}>{s.text('تأكيد إنشاء حملة متوقفة', 'Confirm paused campaign creation')}</Button>
        <Button tone="secondary" disabled={busy} onClick={() => setReview(false)}>{s.text('إلغاء', 'Cancel')}</Button>
      </div>
    </div> : <div className="campaign-created">
      {(created || draft?.checkedAt) && <div className="campaign-created__facts">
        {created && <p>Meta ID: <bdi>{draft.metaId}</bdi></p>}
        {draft?.checkedAt && <p className="campaign-card__text">{s.text('آخر تأكيد للتوقف', 'Last confirmed paused')}: {dateText(draft.checkedAt, s.ar, true)}</p>}
      </div>}
      <div className="campaign-actions">
        {created && <a className="standard-button standard-button--secondary" href={draft.metaUrl} target="_blank" rel="noreferrer">{s.text('فتح في مدير الإعلانات', 'Open in Ads Manager')}</a>}
        {draft && !created && !unknown && <Button disabled={busy} onClick={() => setReview(true)}>{draft.state === 'rejected' ? s.text('إعادة محاولة الإنشاء', 'Retry creation') : s.text('إنشاء حملة متوقفة في Meta', 'Create paused campaign in Meta')}</Button>}
        <Button tone="secondary" disabled={busy} onClick={() => void act(draft && draft.state !== 'not_created' ? 'recheck' : undefined)}>{s.text('إعادة فحص Meta', 'Recheck Meta')}</Button>
      </div>
    </div>}
    {note && <p className="campaign-card__foot">{note}</p>}
  </section>;
}

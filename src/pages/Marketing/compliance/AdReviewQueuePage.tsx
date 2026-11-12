import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck, ExternalLink, RefreshCw, XCircle } from 'lucide-react';
import Button from '@/components/ui/Button';
import ConfirmModal from '@/components/ui/ConfirmModal';
import {
  complianceErrorText,
  decideAdReview,
  listAdReviews,
  type AdReview,
  type ReviewStatus,
} from '@/lib/marketingCompliance/client';
import { normalizeRegaLicence, publicHttpsLandingUrl } from '@/lib/marketingCompliance/preflight';
import { useAppStore } from '@/stores/appStore';
import { platformLabel } from '../connections/model';

/** A creative preview the request may carry; only a public HTTPS picture is shown. */
export function reviewPreview(review: AdReview): { image: string | null; text: string | null } {
  const row = review as unknown as Record<string, unknown>;
  const pick = (...keys: string[]) => keys.map(key => row[key]).find((value): value is string => typeof value === 'string' && Boolean(value.trim())) ?? null;
  const image = publicHttpsLandingUrl(pick('thumbnailUrl', 'thumbnail_url', 'previewUrl', 'preview_url', 'imageUrl', 'image_url'));
  return { image: image ? image.href : null, text: pick('creativeText', 'creative_text', 'headline') };
}

/** Where the reviewed post or campaign opens in the Marketing workspace. */
export function reviewSubjectHref(review: AdReview): string {
  return review.subject_kind === 'campaign'
    ? `/m/campaigns/${encodeURIComponent(review.campaignId ?? review.subject_ref)}`
    : `/m/content/${encodeURIComponent(review.contentId ?? review.subject_ref)}`;
}

function ReviewCard({ review, ar, onDecided }: { review: AdReview; ar: boolean; onDecided: (message: string) => Promise<void> }) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const id = useId();
  const [reason, setReason] = useState('');
  // The reason error waits until someone presses Reject.
  const [rejectTried, setRejectTried] = useState(false);
  const [confirming, setConfirming] = useState<'approve' | 'reject' | null>(null);
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState('');
  const landing = publicHttpsLandingUrl(review.landingUrl);
  const preview = reviewPreview(review);
  const amount = Number(review.amount ?? review.amountSar);
  const needsReason = rejectTried && !reason.trim();

  function ask(approve: boolean) {
    if (!approve) {
      setRejectTried(true);
      if (!reason.trim()) return;
    }
    setError('');
    setConfirming(approve ? 'approve' : 'reject');
  }

  async function decide(approve: boolean) {
    if (!approve && !reason.trim()) return;
    setBusy(approve ? 'approve' : 'reject');
    setError('');
    try {
      await decideAdReview(review.id, approve, reason, review.amount == null || review.amount === '' ? null : Number(review.amount));
      await onDecided(approve
        ? text('اعتُمد الإعلان. يمكن الآن إكمال الجدولة أو التفعيل بعد استيفاء بقية المتطلبات.', 'The ad was approved. Scheduling or activation can continue once its other requirements are met.')
        : text('رُفض الإعلان وسُجل سبب الرفض لصاحبه.', 'The ad was rejected and its reason was recorded for the advertiser.'));
      setConfirming(null);
    } catch (cause) {
      setConfirming(null);
      setError(complianceErrorText(cause, ar));
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="card p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-chocolate">{review.subjectName || text('موضوع المراجعة غير متاح', 'Review subject unavailable')}</h2>
          <p className="text-base text-charcoal mt-1">
            {review.subject_kind === 'campaign' ? text('حملة إعلانية', 'Ad campaign') : text('منشور', 'Post')}
            {' · '}{platformLabel(review.platform, ar)}
          </p>
          <Link to={reviewSubjectHref(review)} className="mt-1 inline-flex min-h-11 items-center gap-2 text-base text-chocolate underline">
            <ExternalLink size={16} aria-hidden="true" />
            {review.subject_kind === 'campaign' ? text('فتح الحملة', 'Open the campaign') : text('فتح المنشور', 'Open the post')}
          </Link>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${review.status === 'approved' ? 'bg-[#E2ECDF] text-[#2F5634]' : review.status === 'rejected' ? 'bg-[#F6DED8] text-[#8E2F22]' : 'bg-sand text-charcoal'}`}>
          {review.status === 'approved' ? text('معتمد', 'Approved') : review.status === 'rejected' ? text('مرفوض', 'Rejected') : text('بانتظار المراجعة', 'Pending review')}
        </span>
      </div>
      <dl className="grid md:grid-cols-2 gap-3 text-base">
        <div>
          <dt className="font-bold text-charcoal">{text('رقم ترخيص الإعلان العقاري', 'REGA advertising licence')}</dt>
          <dd>{review.regaLicence ? <bdi dir="ltr">{normalizeRegaLicence(review.regaLicence)}</bdi> : text('غير مسجل', 'Not recorded')}</dd>
        </div>
        <div>
          <dt className="font-bold text-charcoal">{text('ميزانية الحملة الكاملة', 'Lifetime campaign budget')}</dt>
          <dd>{Number.isFinite(amount) && (review.amount != null || review.amountSar != null)
            ? <span><bdi>{new Intl.NumberFormat('en-SA', { maximumFractionDigits: 2 }).format(amount)}</bdi>{ar ? ' ريال' : ' SAR'}</span>
            : text('غير محددة', 'Not specified')}</dd>
        </div>
      </dl>
      {(preview.image || preview.text) && (
        <div className="flex flex-wrap items-start gap-4">
          {preview.image && <img src={preview.image} alt={text('معاينة تصميم الإعلان', 'Ad creative preview')} className="h-32 w-32 rounded-xl border border-[rgba(107,66,38,0.14)] object-cover" loading="lazy" referrerPolicy="no-referrer" />}
          {preview.text && <p className="min-w-0 flex-1 whitespace-pre-wrap text-base leading-7 text-charcoal"><bdi>{preview.text}</bdi></p>}
        </div>
      )}
      <div>
        <h3 className="font-bold text-charcoal">{text('نص الإعلان', 'Ad caption')}</h3>
        <p className="whitespace-pre-wrap text-base leading-7 text-charcoal mt-2">{review.captionText || text('لا يوجد نص مسجل.', 'No caption recorded.')}</p>
      </div>
      <div>
        <h3 className="font-bold text-charcoal">{text('صفحة الهبوط', 'Landing page')}</h3>
        {review.landingUrl && landing ? (
          <a href={landing.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 text-chocolate underline">
            <ExternalLink size={17} aria-hidden="true" />
            <bdi dir="ltr">{landing.hostname}</bdi>
          </a>
        ) : (
          <p className="text-base text-charcoal mt-2">{review.landingUrl
            ? text('الرابط غير صالح للنشر؛ يجب أن يكون عاماً ويبدأ بـ https.', 'The URL is not valid for publication; it must be public and use HTTPS.')
            : text('لا توجد صفحة هبوط مسجلة.', 'No landing page recorded.')}</p>
        )}
      </div>
      {review.status === 'pending' && (
        <div className="border-t border-sand/30 pt-4 space-y-3">
          <label htmlFor={id} className="block text-base font-bold text-charcoal">
            {text('ملاحظة الاعتماد أو سبب الرفض', 'Approval note or rejection reason')}
          </label>
          <textarea
            id={id}
            rows={3}
            className="w-full rounded-xl border border-sand bg-white p-3 text-base text-charcoal"
            value={reason}
            aria-invalid={needsReason}
            aria-describedby={needsReason ? `${id}-reason-error` : undefined}
            onChange={event => { setReason(event.target.value); setError(''); }}
          />
          <p className="text-sm text-charcoal">{text('ملاحظة الاعتماد اختيارية. سبب الرفض إلزامي.', 'An approval note is optional. A rejection reason is required.')}</p>
          {needsReason && <p id={`${id}-reason-error`} className="rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]" role="alert">{text('اكتب سبب الرفض ليصل إلى صاحب الإعلان.', 'Write a rejection reason for the advertiser.')}</p>}
          {error && <div className="rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]" role="alert">{error}</div>}
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={() => ask(true)}>
              <CheckCircle2 size={18} aria-hidden="true" />
              {busy === 'approve' ? text('جارٍ اعتماد الإعلان…', 'Approving ad…') : text('اعتماد الإعلان', 'Approve ad')}
            </Button>
            <Button type="button" variant="ghost" disabled={Boolean(busy)} onClick={() => ask(false)}>
              <XCircle size={18} aria-hidden="true" />
              {busy === 'reject' ? text('جارٍ رفض الإعلان…', 'Rejecting ad…') : text('رفض الإعلان مع السبب', 'Reject ad with reason')}
            </Button>
          </div>
        </div>
      )}
      {review.status !== 'pending' && review.reason && (
        <div className="border-t border-sand/30 pt-4">
          <h3 className="font-bold text-charcoal">{review.status === 'approved' ? text('ملاحظة الاعتماد', 'Approval note') : text('سبب الرفض', 'Rejection reason')}</h3>
          <p className="whitespace-pre-wrap text-base text-charcoal mt-2">{review.reason}</p>
        </div>
      )}
      <ConfirmModal
        open={confirming !== null}
        danger={confirming === 'reject'}
        busy={Boolean(busy)}
        title={confirming === 'reject' ? text('رفض هذا الإعلان؟', 'Reject this ad?') : text('اعتماد هذا الإعلان؟', 'Approve this ad?')}
        message={confirming === 'reject'
          ? text('سيصل سبب الرفض إلى صاحب الإعلان، ولن يُجدول الإعلان أو يُفعّل حتى يُرسل للمراجعة من جديد.', 'The reason goes to the advertiser, and the ad cannot be scheduled or activated until it is sent for review again.')
          : text('يُسجل اعتمادك باسمك، ويستطيع الفريق بعدها إكمال الجدولة أو التفعيل. الاعتماد لا يتجاوز فحص الترخيص أو العبارات المحظورة.', 'Your approval is recorded under your name, and the team can then complete scheduling or activation. Approval does not bypass the licence or banned-phrase checks.')}
        confirmLabel={confirming === 'reject' ? text('رفض الإعلان', 'Reject ad') : text('اعتماد الإعلان', 'Approve ad')}
        cancelLabel={text('رجوع', 'Go back')}
        onClose={() => { if (!busy) setConfirming(null); }}
        onConfirm={() => void decide(confirming === 'approve')}
      />
    </article>
  );
}

export default function AdReviewQueuePage() {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const [status, setStatus] = useState<ReviewStatus>('pending');
  const [reviews, setReviews] = useState<AdReview[] | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++generation.current;
    setReviews(null);
    setError('');
    try {
      const rows = await listAdReviews(status);
      if (generation.current === ticket) setReviews(rows);
    } catch (cause) {
      if (generation.current === ticket) setError(complianceErrorText(cause, ar));
    }
  }, [status, ar]);
  useEffect(() => { void reload(); }, [reload]);

  const filters: { key: ReviewStatus; label: string }[] = [
    { key: 'pending', label: text('بانتظار المراجعة', 'Pending') },
    { key: 'approved', label: text('المعتمدة', 'Approved') },
    { key: 'rejected', label: text('المرفوضة', 'Rejected') },
  ];
  return (
    <div className="space-y-6 p-4 md:p-6" dir={ar ? 'rtl' : 'ltr'}>
      <header>
        <nav aria-label={text('مسار الصفحة', 'Breadcrumb')} className="text-sm text-chocolate">
          <Link to="/m/campaigns" className="underline">{text('الإعلانات', 'Ads')}</Link>
          {' / '}
          <span aria-current="page">{text('مراجعة الإعلانات', 'Ad reviews')}</span>
        </nav>
        <h1 className="mt-2 text-2xl md:text-3xl font-bold text-chocolate">{text('مراجعة الإعلانات قبل نشرها', 'Review ads before publication')}</h1>
        <p className="text-base leading-7 text-charcoal mt-2">
          {text('راجع الترخيص والنص والرابط والميزانية. الاعتماد لا يتجاوز فحوص الترخيص أو المحتوى المحظور.', 'Review the licence, caption, link and budget. Approval does not bypass licence or banned-content checks.')}
        </p>
      </header>
      <div className="flex flex-wrap gap-2" aria-label={text('حالة المراجعة', 'Review status')}>
        {filters.map(filter => (
          <button
            type="button"
            key={filter.key}
            aria-pressed={status === filter.key}
            className={`min-h-11 rounded-xl px-4 py-2 text-base font-bold border ${status === filter.key ? 'bg-[#302820] text-[#F8F5E9] border-[#302820]' : 'bg-white text-chocolate border-sand'}`}
            onClick={() => { setStatus(filter.key); setMessage(''); }}
          >
            {filter.label}
            {status === filter.key && reviews && <bdi className="ms-1">({reviews.length})</bdi>}
          </button>
        ))}
      </div>
      {message && <div className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634]" role="status">{message}</div>}
      {error && (
        <div className="rounded-xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">
          <p>{error}</p>
          <Button type="button" variant="secondary" className="mt-3" onClick={() => void reload()}>
            <RefreshCw size={17} aria-hidden="true" /> {text('إعادة تحميل المراجعات', 'Reload reviews')}
          </Button>
        </div>
      )}
      {!reviews && !error && (
        <div className="card p-5 space-y-4" role="status">
          <div className="h-7 w-1/2 rounded-xl bg-sand" aria-hidden="true" />
          <div className="h-24 rounded-xl bg-cream" aria-hidden="true" />
          <p className="text-base text-charcoal">{text('جارٍ تحميل طلبات المراجعة…', 'Loading review requests…')}</p>
        </div>
      )}
      {reviews && reviews.length === 0 && !error && (
        <section className="card p-8 text-center space-y-4">
          <ClipboardCheck size={32} className="mx-auto text-chocolate" aria-hidden="true" />
          <h2 className="text-xl font-bold text-chocolate">{text('لا توجد مراجعات في هذه القائمة', 'No reviews in this list')}</h2>
          <p className="text-base text-charcoal">{text('تظهر هنا طلبات المراجعة وحالاتها بعد إرسالها من التسويق.', 'Marketing review requests and their outcomes appear here after they are submitted.')}</p>
          <Button type="button" variant="secondary" onClick={() => void reload()}>
            <RefreshCw size={17} aria-hidden="true" /> {text('تحديث القائمة', 'Refresh list')}
          </Button>
        </section>
      )}
      {reviews && reviews.length > 0 && (
        <div className="space-y-4">
          {reviews.map(review => (
            <ReviewCard key={review.id} review={review} ar={ar} onDecided={async nextMessage => {
              setMessage(nextMessage);
              await reload();
            }} />
          ))}
        </div>
      )}
    </div>
  );
}

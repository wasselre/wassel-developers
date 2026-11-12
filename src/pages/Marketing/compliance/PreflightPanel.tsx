import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ClipboardCheck, ExternalLink, RefreshCw, Send } from 'lucide-react';
import { issueText, type PreflightResult } from '@/lib/marketingCompliance/preflight';

export interface PreflightPanelProps {
  result: PreflightResult | null;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  onRequestReview?: () => void;
  reviewPending?: boolean;
  reviewBusy?: boolean;
  /** The review queue, for people who can open it. */
  reviewQueueHref?: string;
  /** Where and by whom a missing licence is added, shown under that blocker. */
  licenceHelp?: ReactNode;
  ar?: boolean;
}

export function PreflightPanel({
  result,
  loading,
  error,
  onRetry,
  onRequestReview,
  reviewPending = false,
  reviewBusy = false,
  reviewQueueHref,
  licenceHelp,
  ar = true,
}: PreflightPanelProps) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const clear = Boolean(result && !result.blocked.length && !result.needsWasselReview);
  // Nothing left for the team to do but wait for Wassel: say so instead of "needs action".
  const waiting = Boolean(result && !result.blocked.length && result.needsWasselReview && reviewPending);
  const licenceMissing = Boolean(result?.blocked.some(issue => issue.code === 'rega_missing'));
  return (
    <section className="app-card" dir={ar ? 'rtl' : 'ltr'} aria-labelledby="marketing-preflight-title">
      <div className="app-section-head">
        <h3 className="app-panel-title" id="marketing-preflight-title">
          {text('فحص قبل النشر', 'Pre-publication check')}
        </h3>
        {result && !loading && !error && (
          <span className={`app-status ${clear ? 'success' : waiting ? 'neutral' : 'attention'}`}>
            {clear ? text('جاهز', 'Ready') : waiting ? text('بانتظار اعتماد وصل', 'Waiting for Wassel approval') : text('يحتاج إجراء', 'Needs action')}
          </span>
        )}
      </div>
      {loading && (
        <div className="app-stack" role="status" aria-busy="true">
          <div className="h-5 w-2/3 animate-pulse rounded-xl bg-[#E8D9C0]" aria-hidden="true" />
          <div className="h-12 animate-pulse rounded-xl bg-[#E8D9C0]" aria-hidden="true" />
          <div className="app-sidebar-note">{text('جارٍ قراءة الترخيص والنص ومتطلبات النشر…', 'Reading the licence, copy and publishing requirements…')}</div>
        </div>
      )}
      {!loading && error && (
        <div className="app-notice danger" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <div>
            <p>{error}</p>
            {onRetry && (
              <button type="button" className="app-btn" onClick={onRetry}>
                <RefreshCw size={16} aria-hidden="true" />
                {text('إعادة فحص النشر', 'Retry the check')}
              </button>
            )}
          </div>
        </div>
      )}
      {!loading && !error && result && (
        <div className="app-stack">
          {result.blocked.length > 0 && (
            <div className="app-notice danger" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <div>
                <strong>{text('لا يمكن الجدولة أو التفعيل قبل معالجة ما يلي:', 'Resolve these issues before scheduling or activation:')}</strong>
                <ul>
                  {result.blocked.map((issue, index) => <li key={`${issue.code}-${index}`}>{issueText(issue, ar)}</li>)}
                </ul>
                {licenceMissing && licenceHelp && <div style={{ marginTop: 8 }}>{licenceHelp}</div>}
              </div>
            </div>
          )}
          {result.needsWasselReview && (
            <div className="app-notice">
              <ClipboardCheck size={18} aria-hidden="true" />
              <div>
                <strong>{reviewPending
                  ? text('المراجعة مطلوبة وهي الآن بانتظار اعتماد وصل.', 'Review is required and is now waiting for Wassel approval.')
                  : text('تحتاج الحملة إلى مراجعة وصل واعتمادها قبل التفعيل.', 'This campaign needs Wassel review and approval before activation.')}</strong>
                {reviewPending && reviewQueueHref && (
                  <p style={{ marginTop: 8 }}>
                    <Link to={reviewQueueHref} className="inline-flex min-h-11 items-center gap-2 underline">
                      <ExternalLink size={16} aria-hidden="true" />
                      {text('فتح قائمة مراجعة الإعلانات', 'Open the ad review queue')}
                    </Link>
                  </p>
                )}
                {onRequestReview && !reviewPending && !result.blocked.length && (
                  <div style={{ marginTop: 12 }}>
                    <button type="button" className="app-btn primary" disabled={reviewBusy} onClick={onRequestReview}>
                      <Send size={16} aria-hidden="true" />
                      {reviewBusy ? text('جارٍ إرسال المراجعة…', 'Sending for review…') : text('إرسال للمراجعة', 'Send for review')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          {result.warnings.length > 0 && (
            <div className="app-notice">
              <AlertCircle size={18} aria-hidden="true" />
              <div>
                <strong>{text('تنبيهات لا تمنع النشر:', 'Warnings that do not block publication:')}</strong>
                <ul>
                  {result.warnings.map((issue, index) => <li key={`${issue.code}-${index}`}>{issueText(issue, ar)}</li>)}
                </ul>
              </div>
            </div>
          )}
          {clear && (
            <div className="app-notice">
              <CheckCircle2 size={18} aria-hidden="true" />
              <p>{text('اجتاز المحتوى فحص الترخيص والنص. يعاد الفحص على الخادم عند الجدولة والنشر.', 'The content passed the licence and copy check. The server checks it again when scheduling and publishing.')}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

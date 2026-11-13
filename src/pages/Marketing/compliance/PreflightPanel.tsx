import { useId } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { issueText, type PreflightResult } from '@/lib/marketingCompliance/preflight';

export interface PreflightPanelProps {
  result: PreflightResult | null;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  ar?: boolean;
}

/**
 * The copy and landing-page check before scheduling or turning a campaign on. Owner decision,
 * 13 November 2026: Wassel does not check REGA licences or approve ads; the client answers for them.
 */
export function PreflightPanel({
  result,
  loading,
  error,
  onRetry,
  ar = true,
}: PreflightPanelProps) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const clear = Boolean(result && !result.blocked.length);
  const titleId = useId();
  return (
    <section className="app-card" dir={ar ? 'rtl' : 'ltr'} aria-labelledby={titleId}>
      <div className="app-section-head">
        <h3 className="app-panel-title" id={titleId}>
          {text('فحص قبل النشر', 'Pre-publication check')}
        </h3>
        {result && !loading && !error && (
          <span className={`app-status ${clear ? 'success' : 'attention'}`}>
            {clear ? text('جاهز', 'Ready') : text('يحتاج إجراء', 'Needs action')}
          </span>
        )}
      </div>
      {loading && (
        <div className="app-stack" role="status" aria-busy="true">
          <div className="h-5 w-2/3 animate-pulse rounded-xl bg-sand" aria-hidden="true" />
          <div className="h-12 animate-pulse rounded-xl bg-sand" aria-hidden="true" />
          <div className="app-sidebar-note">{text('جارٍ قراءة النص ورابط صفحة الهبوط…', 'Reading the copy and the landing-page link…')}</div>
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
              <p>{text('اجتاز النص ورابط صفحة الهبوط الفحص. يعاد الفحص على الخادم عند الجدولة والتفعيل.', 'The copy and the landing-page link passed the check. The server checks them again when scheduling and turning on.')}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

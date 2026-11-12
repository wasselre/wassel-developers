import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PreflightPanel } from './PreflightPanel';
import type { PreflightResult } from '@/lib/marketingCompliance/preflight';

const blocked: PreflightResult = {
  blocked: [
    { code: 'rega_missing', message: 'أضف رقم ترخيص الإعلان العقاري من هيئة العقار في بطاقة المشروع قبل الجدولة أو التفعيل' },
    { code: 'secret_internal_code', message: 'اكتب رقم الترخيص في النص أو على التصميم' },
  ],
  warnings: [{ code: 'landing_not_checked', message: 'لم يُفحص عمل رابط صفحة الهبوط بعد' }],
  needsWasselReview: false,
};

describe('PreflightPanel', () => {
  it('lists blockers and warnings in plain Arabic without exposing issue codes', () => {
    const html = renderToStaticMarkup(<PreflightPanel result={blocked} loading={false} />);
    expect(html).toContain('فحص قبل النشر');
    expect(html).toContain('أضف رقم ترخيص الإعلان العقاري');
    expect(html).toContain('اكتب رقم الترخيص في النص أو على التصميم');
    expect(html).toContain('لم يُفحص عمل رابط صفحة الهبوط بعد');
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('secret_internal_code');
    expect(html).not.toContain('rega_missing');
    expect(html).not.toContain('landing_not_checked');
  });

  it('shows loading and a useful retry state', () => {
    expect(renderToStaticMarkup(<PreflightPanel result={null} loading />)).toContain('جارٍ قراءة الترخيص');
    const html = renderToStaticMarkup(<PreflightPanel result={null} loading={false} error="تعذر الاتصال. أعد المحاولة." onRetry={vi.fn()} />);
    expect(html).toContain('تعذر الاتصال. أعد المحاولة.');
    expect(html).toContain('إعادة فحص النشر');
  });

  it('requires a campaign review and offers its idempotent request action', () => {
    const html = renderToStaticMarkup(<PreflightPanel result={{ blocked: [], warnings: [], needsWasselReview: true }} loading={false} onRequestReview={vi.fn()} />);
    expect(html).toContain('تحتاج الحملة إلى مراجعة وصل');
    expect(html).toContain('إرسال للمراجعة');
    const pending = renderToStaticMarkup(<PreflightPanel result={{ blocked: [], warnings: [], needsWasselReview: true }} loading={false} onRequestReview={vi.fn()} reviewPending />);
    expect(pending).toContain('بانتظار اعتماد وصل');
    expect(pending).not.toContain('إرسال للمراجعة');
  });

  it('does not claim publication while the check is clear only', () => {
    const html = renderToStaticMarkup(<PreflightPanel result={{ blocked: [], warnings: [], needsWasselReview: false }} loading={false} />);
    expect(html).toContain('اجتاز المحتوى فحص الترخيص والنص');
    expect(html).toContain('يعاد الفحص على الخادم');
  });
});

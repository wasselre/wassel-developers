import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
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

  it('shows each issue in English on English screens, and Arabic when no English text exists', () => {
    const html = renderToStaticMarkup(<PreflightPanel ar={false} loading={false} result={{
      blocked: [{ code: 'rega_not_displayed', message: 'اكتب رقم الترخيص في نص المنشور', en: 'Write the licence number in the post caption' }],
      warnings: [{ code: 'legacy', message: 'تنبيه قديم' }],
      needsWasselReview: false,
    }} />);
    expect(html).toContain('Write the licence number in the post caption');
    expect(html).not.toContain('اكتب رقم الترخيص في نص المنشور');
    expect(html).toContain('تنبيه قديم');
  });

  it('says it is waiting for Wassel, not that it needs action, while only the review is pending', () => {
    const html = renderToStaticMarkup(<MemoryRouter><PreflightPanel loading={false} reviewPending reviewQueueHref="/m/ad-reviews"
      result={{ blocked: [], warnings: [], needsWasselReview: true }} /></MemoryRouter>);
    expect(html).toContain('app-status neutral');
    expect(html).not.toContain('يحتاج إجراء');
    expect(html).toContain('href="/m/ad-reviews"');
    expect(html).toContain('فتح قائمة مراجعة الإعلانات');
    const noQueue = renderToStaticMarkup(<PreflightPanel loading={false} reviewPending result={{ blocked: [], warnings: [], needsWasselReview: true }} />);
    expect(noQueue).not.toContain('فتح قائمة مراجعة الإعلانات');
  });

  it('draws a skeleton while loading and shows licence help only under a missing licence', () => {
    expect(renderToStaticMarkup(<PreflightPanel result={null} loading />)).toContain('animate-pulse');
    const help = <p>where-to-add</p>;
    expect(renderToStaticMarkup(<PreflightPanel loading={false} licenceHelp={help} result={blocked} />)).toContain('where-to-add');
    expect(renderToStaticMarkup(<PreflightPanel loading={false} licenceHelp={help}
      result={{ blocked: [{ code: 'banned_phrase', message: 'احذف' }], warnings: [], needsWasselReview: false }} />)).not.toContain('where-to-add');
  });
});

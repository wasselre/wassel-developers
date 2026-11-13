import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PreflightPanel } from './PreflightPanel';
import type { PreflightResult } from '@/lib/marketingCompliance/preflight';

const blocked: PreflightResult = {
  blocked: [
    { code: 'banned_phrase', message: 'احذف العبارة الدعائية المحظورة: عائد مضمون' },
    { code: 'secret_internal_code', message: 'استخدم رابط صفحة هبوط عاماً يبدأ بـ https' },
  ],
  warnings: [{ code: 'landing_not_checked', message: 'لم يُفحص عمل رابط صفحة الهبوط بعد' }],
};

describe('PreflightPanel', () => {
  it('lists blockers and warnings in plain Arabic without exposing issue codes', () => {
    const html = renderToStaticMarkup(<PreflightPanel result={blocked} loading={false} />);
    expect(html).toContain('فحص قبل النشر');
    expect(html).toContain('احذف العبارة الدعائية المحظورة');
    expect(html).toContain('استخدم رابط صفحة هبوط عاماً');
    expect(html).toContain('لم يُفحص عمل رابط صفحة الهبوط بعد');
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('secret_internal_code');
    expect(html).not.toContain('banned_phrase');
    expect(html).not.toContain('landing_not_checked');
  });

  it('shows loading and a useful retry state', () => {
    const loading = renderToStaticMarkup(<PreflightPanel result={null} loading />);
    expect(loading).toContain('جارٍ قراءة النص');
    expect(loading).toContain('animate-pulse');
    const html = renderToStaticMarkup(<PreflightPanel result={null} loading={false} error="تعذر الاتصال. أعد المحاولة." onRetry={vi.fn()} />);
    expect(html).toContain('تعذر الاتصال. أعد المحاولة.');
    expect(html).toContain('إعادة فحص النشر');
  });

  it('is ready with no licence and offers no review: Wassel neither checks licences nor approves ads', () => {
    const html = renderToStaticMarkup(<PreflightPanel result={{ blocked: [], warnings: [] }} loading={false} />);
    expect(html).toContain('جاهز');
    expect(html).toContain('يعاد الفحص على الخادم');
    for (const gone of ['ترخيص', 'مراجعة وصل', 'إرسال للمراجعة', 'اعتماد وصل', '/m/ad-reviews']) expect(html).not.toContain(gone);
    const english = renderToStaticMarkup(<PreflightPanel ar={false} result={{ blocked: [], warnings: [] }} loading={false} />);
    for (const gone of ['licence', 'REGA', 'review', 'approval']) expect(english).not.toContain(gone);
  });

  it('shows each issue in English on English screens, and Arabic when no English text exists', () => {
    const html = renderToStaticMarkup(<PreflightPanel ar={false} loading={false} result={{
      blocked: [{ code: 'banned_phrase', message: 'احذف العبارة', en: 'Remove the phrase' }],
      warnings: [{ code: 'legacy', message: 'تنبيه قديم' }],
    }} />);
    expect(html).toContain('Remove the phrase');
    expect(html).not.toContain('احذف العبارة');
    expect(html).toContain('تنبيه قديم');
  });
});

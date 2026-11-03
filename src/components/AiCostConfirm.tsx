import { useCallback, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/stores/appStore';
import { sar } from '@/lib/commerce/format';
import { aiUsageApi, type AiEstimate } from '@/lib/aiUsage/client';

interface Ask { feature: string; units: number; what: { ar: string; en: string } }

/**
 * Before a big AI job (docs/ai-billing.md): the screen shows what it is likely to cost and asks
 * to continue. The estimate comes from what this feature's calls cost here lately, or its
 * per-call limit before there is history, and says whether it fits what is left this month.
 *
 *   const { confirmCost, costDialog } = useAiCostConfirm();
 *   if (await confirmCost({ feature: 'studio_writer', units: posts.length, what: { ar, en } })) start();
 *   ...
 *   {costDialog}
 */
export function useAiCostConfirm(api: Pick<typeof aiUsageApi, 'estimate'> = aiUsageApi): { confirmCost: (ask: Ask) => Promise<boolean>; costDialog: ReactNode } {
  const isAr = useAppStore((s) => s.language === 'ar');
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [estimate, setEstimate] = useState<AiEstimate | null>(null);
  const [error, setError] = useState('');
  const resolver = useRef<((go: boolean) => void) | null>(null);

  const confirmCost = useCallback((next: Ask) => new Promise<boolean>((resolve) => {
    resolver.current = resolve;
    setAsk(next); setEstimate(null); setError('');
    api.estimate(next.feature, Math.max(1, next.units))
      .then(setEstimate)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }), [api]);

  const answer = (go: boolean) => {
    resolver.current?.(go);
    resolver.current = null;
    setAsk(null);
  };

  const costDialog = ask ? createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) answer(false); }}>
      <div role="dialog" aria-modal="true" aria-label={t('Estimated AI cost', 'التكلفة المتوقعة للذكاء الاصطناعي')} dir={isAr ? 'rtl' : 'ltr'}
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl ring-1 ring-sand/60">
        <h3 className="text-base font-bold text-chocolate mb-1">{t('Estimated AI cost', 'التكلفة المتوقعة للذكاء الاصطناعي')}</h3>
        <p className="text-sm text-charcoal/70 mb-4">{isAr ? ask.what.ar : ask.what.en}</p>
        {error ? <p role="alert" className="text-sm text-red-700 mb-4">{t(`The estimate could not be read: ${error}`, `تعذّرت قراءة التقدير: ${error}`)}</p>
          : !estimate ? <p role="status" className="text-sm text-charcoal/50 mb-4">{t('Working it out…', 'جارٍ الحساب…')}</p>
          : <div className="mb-4 space-y-1 text-sm">
            <p className="text-2xl font-bold text-chocolate">{t('About', 'نحو')} {sar(estimate.estimate_sar, isAr)}</p>
            <p className="text-xs text-charcoal/50">{estimate.basis === 'history'
              ? t(`From what ${estimate.calls_seen} recent calls of this feature cost here, about ${sar(estimate.per_unit_sar, false)} each.`, `بحسب تكلفة ${estimate.calls_seen} طلباً حديثاً لهذه الميزة، نحو ${sar(estimate.per_unit_sar, true)} للطلب.`)
              : t('This feature has no history here yet, so this is its upper estimate per call.', 'لا سجلّ لهذه الميزة هنا بعد، فهذا أعلى تقدير لكل طلب.')}</p>
            {estimate.paused && <p className="text-red-700">{t('This feature is paused right now; the job will wait until it resumes.', 'هذه الميزة متوقفة الآن، وسينتظر العمل حتى تُستأنف.')}</p>}
            {!estimate.fits && <p className="text-amber-700">{t('This is more than is left this month. The job waits once the ceiling is reached, until it is raised or the month ends.',
              'هذا أكثر من المتبقي هذا الشهر. يتوقف العمل عند بلوغ السقف حتى يُرفع أو ينتهي الشهر.')}</p>}
            {estimate.remaining_sar !== null && <p className="text-xs text-charcoal/50">{t('Left this month', 'المتبقي هذا الشهر')}: {sar(estimate.remaining_sar, isAr)}</p>}
          </div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="rounded-xl border border-sand px-4 py-2 text-sm" onClick={() => answer(false)}>{t('Cancel', 'إلغاء')}</button>
          <button type="button" className="rounded-xl bg-copper px-4 py-2 text-sm font-bold text-white disabled:opacity-50" disabled={!estimate && !error} onClick={() => answer(true)}>{t('Continue', 'متابعة')}</button>
        </div>
      </div>
    </div>,
    document.body,
  ) : null;

  return { confirmCost, costDialog };
}

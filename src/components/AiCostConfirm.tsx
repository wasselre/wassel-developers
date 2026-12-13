import { withRiyal } from '@/components/ui/standard/format';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/stores/appStore';
import { aiSar, aiUsageApi, countText, type AiEstimate } from '@/lib/aiUsage/client';

interface Ask { feature: string; units: number; what: { ar: string; en: string } }

/** The price of one action to three decimals, so the count times it adds up to the total. */
const perAction = (v: number, ar: boolean) => v > 0 && v < 0.0005
  ? (ar ? 'أقل من 0.001\u00a0ر.س\u061c' : 'under SAR\u00a00.001')
  : withRiyal(Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 }), ar ? 'ar' : 'en');

const perActionWords = (v: number, ar: boolean) => v > 0 && v < 0.0005 ? '' : ar ? 'نحو ' : 'about ';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Before a big AI job (docs/ai-billing.md): the screen shows what it is likely to cost and asks
 * to continue. The estimate comes from what this feature's calls cost here lately, or its
 * per-call limit before there is history, and says whether it fits what is left this month.
 * A real dialog: focus moves in and stays there, Escape cancels, and focus goes back after.
 *
 *   const { confirmCost, costDialog } = useAiCostConfirm();
 *   if (await confirmCost({ feature: 'studio_writer', units: posts.length, what: { ar, en } })) start();
 *   ...
 *   {costDialog}
 */
export function useAiCostConfirm(api: Pick<typeof aiUsageApi, 'estimate'> = aiUsageApi): { confirmCost: (ask: Ask) => Promise<boolean>; costDialog: ReactNode } {
  const isAr = useAppStore((s) => s.language === 'ar');
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const money = (v: unknown) => aiSar(v, isAr);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [estimate, setEstimate] = useState<AiEstimate | null>(null);
  const [error, setError] = useState('');
  const resolver = useRef<((go: boolean) => void) | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const confirmCost = useCallback((next: Ask) => new Promise<boolean>((resolve) => {
    resolver.current = resolve;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsk(next); setEstimate(null); setError('');
    api.estimate(next.feature, Math.max(1, next.units))
      .then(setEstimate)
      .catch((e: unknown) => {
        // The person sees the translated sentence; the server's own words are for whoever debugs it.
        console.error('AI cost estimate failed:', e);
        setError(e instanceof Error ? e.message : String(e));
      });
  }), [api]);

  const answer = useCallback((go: boolean) => {
    resolver.current?.(go);
    resolver.current = null;
    setAsk(null);
    const back = opener.current;
    opener.current = null;
    if (back && document.contains(back)) window.setTimeout(() => back.focus(), 0);
  }, []);

  // Focus moves into the dialog as it opens: onto Cancel, the safe choice.
  useEffect(() => {
    if (!ask) return;
    const first = dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? dialogRef.current)?.focus();
  }, [ask]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.stopPropagation(); answer(false); return; }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) { e.preventDefault(); return; }
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const costDialog = ask ? createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) answer(false); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="ai-cost-title" tabIndex={-1} onKeyDown={onKeyDown} dir={isAr ? 'rtl' : 'ltr'}
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl ring-1 ring-sand/60 focus:outline-none">
        <h3 id="ai-cost-title" className="text-base font-bold text-chocolate mb-1">{t('Estimated AI cost', 'التكلفة المتوقعة للذكاء الاصطناعي')}</h3>
        <p className="text-sm text-charcoal/70 mb-4">{isAr ? ask.what.ar : ask.what.en}</p>
        {error ? <div role="alert" className="mb-4">
            <p className="text-sm text-red-700">{t('The estimate could not be read. You can still continue: the job waits if this month\'s AI budget runs out.',
              'تعذّرت قراءة التقدير. يمكنك المتابعة: ينتظر العمل إن نفد رصيد الذكاء الاصطناعي لهذا الشهر.')}</p>
          </div>
          : !estimate ? <p role="status" className="text-sm text-charcoal/70 mb-4">{t('Working it out…', 'جارٍ الحساب…')}</p>
          : <div className="mb-4 space-y-1 text-sm">
            <p className="text-2xl font-bold text-chocolate">{estimate.estimate_sar > 0 && estimate.estimate_sar < 0.005
              ? money(estimate.estimate_sar)
              : <>{estimate.basis === 'limit' ? t('Up to', 'بحدٍّ أقصى') : t('About', 'نحو')} {money(estimate.estimate_sar)}</>}</p>
            <p className="text-xs text-charcoal/70">{estimate.basis === 'history'
              ? t(`From what this feature's recent AI actions cost here (${countText(estimate.calls_seen, false)} seen): ${perActionWords(estimate.per_unit_sar, false)}${perAction(estimate.per_unit_sar, false)} per AI action, ${countText(estimate.units, false)} of them.`,
                `بحسب تكلفة العمليات الحديثة لهذه الميزة هنا (عددها ${countText(estimate.calls_seen, true)}): ${perActionWords(estimate.per_unit_sar, true)}${perAction(estimate.per_unit_sar, true)} للعملية، وعدد العمليات ${countText(estimate.units, true)}.`)
              : t(`This feature has no history here yet, so this is its upper estimate: ${countText(estimate.units, false)} AI actions at most ${perAction(estimate.per_unit_sar, false)} each.`,
                `لا سجلّ لهذه الميزة هنا بعد، فهذا أعلى تقدير: عدد العمليات ${countText(estimate.units, true)}، أقصى تكلفة للعملية ${perAction(estimate.per_unit_sar, true)}.`)}</p>
            {estimate.paused && <p className="text-red-700">{t('This feature is paused right now; the job will wait until it resumes.', 'هذه الميزة متوقفة الآن، وسينتظر العمل حتى تُستأنف.')}</p>}
            {!estimate.fits && <p className="text-amber-800">{t('This is more than is left this month. The job waits once the ceiling is reached, until it is raised or the month ends.',
              'هذا أكثر من المتبقي هذا الشهر. ينتظر العمل عند بلوغ السقف حتى يُرفع أو ينتهي الشهر.')}</p>}
            {estimate.remaining_sar !== null && <p className="text-xs text-charcoal/70">{t('Left this month', 'المتبقي هذا الشهر')}: {money(estimate.remaining_sar)}</p>}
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

import { useEffect, useId, useState, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useCanAccessPage } from "@/hooks/usePermission";
import { complianceErrorText, confirmCampaignRega, requestReview, type MarketingComplianceContext } from "@/lib/marketingCompliance/client";
import { normalizeRegaLicence, runMarketingPreflight, validRegaLicence } from "@/lib/marketingCompliance/preflight";
import { useStudio } from "../StudioWorkspace";
import { usePreflight } from "./usePreflight";
import { PreflightPanel } from "./PreflightPanel";
import { LicenceHelp } from "./ContentCompliancePanel";

export interface CampaignSpendCheckInput {
  /** The local campaign this Meta object belongs to; null when it is not matched yet. */
  campaignId: string | null;
  /** Turning on, or raising the lifetime budget: both spend money. */
  spends: boolean;
  /** The lifetime budget at the platform that this step asks for (the server judges the same amount). */
  amountSar: number | null;
  dailyBudget: boolean;
  turningOn: boolean;
}

/** Does Wassel's approval cover this amount? One given without an amount covers only amounts below the threshold. */
export function approvalCovers(context: MarketingComplianceContext, amount: number | null): boolean {
  if (!context.hasApprovedReview && context.approvedAmountSar == null) return false;
  const approved = context.approvedAmountSar == null ? null : Number(context.approvedAmountSar);
  if (approved !== null && Number.isFinite(approved)) return amount === null || approved >= amount;
  return Boolean(context.hasApprovedReview) && (amount ?? 0) < context.settings.review_threshold_sar;
}

/**
 * The pre-flight of a campaign about to spend: the REGA licence its ads carry, and Wassel's review for a
 * first campaign or one at or above the review threshold, judged on the platform budget being asked for.
 * The server runs the same checks. This shows them, lets a campaign manager record the licence and confirm
 * it is shown in the ads, sends the campaign for review at that amount, and explains the hold.
 */
export function useCampaignSpendCheck({ campaignId, spends, amountSar, dailyBudget, turningOn }: CampaignSpendCheckInput): { blocked: boolean; view: ReactNode } {
  const s = useStudio();
  const canManage = useHas("marketing", "campaigns.manage");
  const canEditProject = useHas("inventory", "projects.edit");
  const canOpenReviews = useCanAccessPage("marketing_ad_reviews");
  const preflight = usePreflight({ kind: "campaign", ref: campaignId, platform: "meta", enabled: spends, canRequestReview: false, ar: s.ar });
  const [review, setReview] = useState<{ busy: boolean; sent: boolean; error: string | null }>({ busy: false, sent: false, error: null });
  const context = preflight.context;
  const check = context ? runMarketingPreflight({ ...context, amountSar: amountSar ?? undefined, hasApprovedReview: approvalCovers(context, amountSar) }) : null;
  const needsReview = Boolean(check?.needsWasselReview);
  const regaIssue = check?.blocked.some(issue => issue.code.startsWith("rega_")) ?? false;
  const pendingCovers = context?.reviewStatus === "pending";
  const blocked = spends && (!campaignId || preflight.loading || Boolean(preflight.error) || Boolean(check?.blocked.length) || needsReview);

  async function askForReview() {
    if (!campaignId || amountSar === null) return;
    setReview({ busy: true, sent: false, error: null });
    try {
      await requestReview({ kind: "campaign", ref: campaignId, platform: "meta", amountSar });
      setReview({ busy: false, sent: true, error: null });
      await preflight.reload();
    } catch (e) {
      setReview({ busy: false, sent: false, error: complianceErrorText(e, s.ar) });
    }
  }

  const view = (
    <>
      {turningOn && dailyBudget && (
        <p className="app-muted">{s.text("تستخدم هذه الحملة ميزانية يومية، ووصل يدعم الميزانية الكاملة فقط. غيّرها في ميتا إلى ميزانية كاملة مع تاريخ انتهاء، ثم شغّلها من هنا.", "This campaign uses a daily budget, and Wassel supports lifetime budgets only. Change it at Meta to a lifetime budget with an end date, then turn it on here.")}</p>
      )}
      {spends && (
        <p className="app-muted">{s.text("إذا كانت وصل تدفع لحساب الإعلانات هذا، تُحجز الميزانية مع رسوم خدمة وصل من المحفظة قبل الإرسال، ويعود الباقي بعد انتهاء الحملة بثلاثة أيام. الحساب المملوك لشركتكم يدفع لميتا مباشرة ولا يُحجز له شيء.", "If Wassel pays for this ad account, the budget plus Wassel's service fee is held from the wallet before anything is sent, and the rest comes back 3 days after the campaign ends. An ad account your company owns pays Meta directly, and nothing is held.")}</p>
      )}
      {spends && !campaignId && (
        <div className="app-notice"><AlertCircle size={17} aria-hidden="true" /><span>{s.text("اربط هذه الحملة بحملة في وصل أولاً حتى يُفحص ترخيصها ومراجعتها.", "Match this campaign to a campaign in Wassel first, so its licence and review can be checked.")}</span></div>
      )}
      {spends && campaignId && (
        <PreflightPanel ar={s.ar} result={check} loading={preflight.loading} error={preflight.error ?? review.error} onRetry={() => void preflight.reload()}
          onRequestReview={canManage && amountSar !== null ? () => void askForReview() : undefined}
          reviewPending={review.sent || (pendingCovers && needsReview)}
          reviewBusy={review.busy}
          reviewQueueHref={canOpenReviews ? "/m/ad-reviews" : undefined}
          licenceHelp={<LicenceHelp kind="campaign" ar={s.ar} projectId={context?.projectId} canEditContent={canManage} canEditProject={canEditProject} />} />
      )}
      {spends && campaignId && context && regaIssue && canManage && (
        <CampaignRegaForm campaignId={campaignId} context={context} onSaved={() => preflight.reload()} />
      )}
    </>
  );
  return { blocked, view };
}

function CampaignRegaForm({ campaignId, context, onSaved }: { campaignId: string; context: MarketingComplianceContext; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const id = useId();
  const initial = context.campaignRegaLicence ?? context.projectRegaLicence ?? "";
  const [licence, setLicence] = useState(initial);
  const [shown, setShown] = useState(Boolean(context.regaShownInAds));
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [touched, setTouched] = useState(false);
  useEffect(() => { setLicence(initial); setShown(Boolean(context.regaShownInAds)); }, [initial, context.regaShownInAds]);
  const normalized = normalizeRegaLicence(licence);
  const valid = validRegaLicence(normalized);
  async function save() {
    setState({ busy: true, error: null });
    try {
      await confirmCampaignRega(campaignId, normalized, shown);
      await onSaved();
      setState({ busy: false, error: null });
    } catch (e) {
      setState({ busy: false, error: complianceErrorText(e, s.ar) });
    }
  }
  return (
    <div className="app-fields">
      <label htmlFor={`${id}-licence`} className="app-label">{s.text("رقم ترخيص الإعلان في إعلانات الحملة", "Advertising licence number in the campaign's ads")}</label>
      <input id={`${id}-licence`} dir="ltr" inputMode="numeric" value={licence} onChange={(e) => setLicence(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={touched && Boolean(licence) && !valid} />
      <label htmlFor={`${id}-shown`} className="inline-flex min-h-11 items-center gap-2">
        <input id={`${id}-shown`} type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
        <span>{s.text("أؤكد أن رقم الترخيص ظاهر في إعلانات هذه الحملة", "I confirm the licence number is shown in this campaign's ads")}</span>
      </label>
      {touched && Boolean(licence) && !valid && <p className="app-notice danger" role="alert">{s.text("رقم الترخيص يتكون من 7 إلى 12 رقماً.", "The licence number has 7 to 12 digits.")}</p>}
      {state.error && <p className="app-notice danger" role="alert">{state.error}</p>}
      <button type="button" className="app-btn" disabled={state.busy || !valid || !shown} onClick={() => void save()}>
        {state.busy ? s.text("جارٍ الحفظ…", "Saving…") : s.text("حفظ الترخيص", "Save the licence")}
      </button>
      {(!valid || !shown) && <p className="app-muted">{s.text("أدخل رقماً صحيحاً وأكّد ظهوره لحفظه.", "Enter a valid number and confirm it is shown to save it.")}</p>}
    </div>
  );
}

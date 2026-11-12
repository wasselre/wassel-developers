import { useState, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { complianceErrorText, requestReview } from "@/lib/marketingCompliance/client";
import { runMarketingPreflight } from "@/lib/marketingCompliance/preflight";
import { useStudio } from "../StudioWorkspace";
import { usePreflight } from "./usePreflight";
import { PreflightPanel } from "./PreflightPanel";

export interface CampaignSpendCheckInput {
  /** The local campaign this Meta object belongs to; null when it is not matched yet. */
  campaignId: string | null;
  /** Turning on, or raising the lifetime budget: both spend money. */
  spends: boolean;
  /** The new lifetime budget when raising; undefined when turning on. */
  raisedTo?: number;
  dailyBudget: boolean;
  turningOn: boolean;
}

/**
 * The pre-flight of a campaign that is about to spend: the REGA licence and Wassel's review for a first
 * campaign or one at or above the review threshold, judged on the amount being asked for. The same checks
 * run on the server; this shows them, lets the marketer send the campaign for review, and explains the hold.
 */
export function useCampaignSpendCheck({ campaignId, spends, raisedTo, dailyBudget, turningOn }: CampaignSpendCheckInput): { blocked: boolean; view: ReactNode } {
  const s = useStudio();
  const canRequestReview = useHas("marketing", "campaigns.manage");
  const preflight = usePreflight({ kind: "campaign", ref: campaignId, platform: "meta", enabled: spends, canRequestReview, ar: s.ar });
  const [raise, setRaise] = useState<{ busy: boolean; sent: boolean; error: string | null }>({ busy: false, sent: false, error: null });
  const raising = raisedTo !== undefined;
  // An approval covers only the amount it was given for, so a larger budget is judged on the new amount.
  const check = raising && preflight.context
    ? runMarketingPreflight({ ...preflight.context, amountSar: raisedTo, hasApprovedReview: preflight.context.hasApprovedReview && (preflight.context.amountSar ?? 0) >= raisedTo })
    : preflight.result;
  const needsReview = Boolean(check?.needsWasselReview);
  const blocked = spends && (!campaignId || preflight.loading || Boolean(preflight.error) || Boolean(check?.blocked.length) || needsReview);

  async function askForRaise() {
    if (!campaignId || raisedTo === undefined) return;
    setRaise({ busy: true, sent: false, error: null });
    try {
      await requestReview({ kind: "campaign", ref: campaignId, platform: "meta", amountSar: raisedTo });
      setRaise({ busy: false, sent: true, error: null });
      await preflight.reload();
    } catch (e) {
      setRaise({ busy: false, sent: false, error: complianceErrorText(e, s.ar) });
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
        <div className="app-notice"><AlertCircle size={17} /><span>{s.text("اربط هذه الحملة بحملة في وصل أولاً حتى يُفحص ترخيصها ومراجعتها.", "Match this campaign to a campaign in Wassel first, so its licence and review can be checked.")}</span></div>
      )}
      {spends && campaignId && (
        <PreflightPanel result={check} loading={preflight.loading} error={preflight.error ?? raise.error} onRetry={() => void preflight.reload()}
          onRequestReview={raising ? (canRequestReview ? () => void askForRaise() : undefined) : preflight.requestReview ? () => void preflight.requestReview?.() : undefined}
          reviewPending={raising ? raise.sent || (preflight.reviewPending && needsReview) : preflight.reviewPending}
          reviewBusy={raising ? raise.busy : preflight.reviewBusy} />
      )}
    </>
  );
  return { blocked, view };
}

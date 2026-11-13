import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { runMarketingPreflight } from "@/lib/marketingCompliance/preflight";
import { useStudio } from "../StudioWorkspace";
import { usePreflight } from "./usePreflight";
import { PreflightPanel } from "./PreflightPanel";

export interface CampaignSpendCheckInput {
  /** The local campaign this Meta object belongs to; null when it is not matched yet. */
  campaignId: string | null;
  /** Turning on, or raising the lifetime budget: both spend money. */
  spends: boolean;
  /** The lifetime budget at the platform that this step asks for. */
  amountSar: number | null;
  dailyBudget: boolean;
  turningOn: boolean;
}

/**
 * What a campaign about to spend shows: the daily-budget notice, how the wallet hold works, and, when it
 * is being turned on, the copy and landing-page check the server runs again. Owner decision, 13 November
 * 2026: Wassel does not approve clients' ads and does not check REGA licences, so neither is asked for.
 */
export function useCampaignSpendCheck({ campaignId, spends, amountSar, dailyBudget, turningOn }: CampaignSpendCheckInput): { blocked: boolean; view: ReactNode } {
  const s = useStudio();
  const checks = spends && turningOn;
  const preflight = usePreflight({ kind: "campaign", ref: campaignId, platform: "meta", enabled: checks, ar: s.ar });
  const context = preflight.context;
  const check = context ? runMarketingPreflight({ ...context, amountSar: amountSar ?? undefined }) : null;
  const blocked = spends && (!campaignId || (checks && (preflight.loading || Boolean(preflight.error) || Boolean(check?.blocked.length))));

  const view = (
    <>
      {turningOn && dailyBudget && (
        <p className="app-muted">{s.text("تستخدم هذه الحملة ميزانية يومية، ووصل يدعم الميزانية الكاملة فقط. غيّرها في ميتا إلى ميزانية كاملة مع تاريخ انتهاء، ثم شغّلها من هنا.", "This campaign uses a daily budget, and Wassel supports lifetime budgets only. Change it at Meta to a lifetime budget with an end date, then turn it on here.")}</p>
      )}
      {turningOn && (
        <p className="app-muted">{s.text("إذا كانت وصل تدفع لحساب الإعلانات هذا، تُحجز الميزانية مع رسوم خدمة وصل من المحفظة قبل الإرسال، ويعود الباقي بعد انتهاء الحملة بثلاثة أيام. الحساب المملوك لشركتكم يدفع لميتا مباشرة ولا يُحجز له شيء.", "If Wassel pays for this ad account, the budget plus Wassel's service fee is held from the wallet before anything is sent, and the rest comes back 3 days after the campaign ends. An ad account your company owns pays Meta directly, and nothing is held.")}</p>
      )}
      {spends && !campaignId && (
        <div className="app-notice"><AlertCircle size={17} aria-hidden="true" /><span>{s.text("اربط هذه الحملة بحملة في وصل أولاً حتى نتحقق من تصاميمها ونربط نتائجها بها.", "Match this campaign to a campaign in Wassel first, so its designs can be checked and its results linked to it.")}</span></div>
      )}
      {checks && campaignId && (
        <PreflightPanel ar={s.ar} result={check} loading={preflight.loading} error={preflight.error} onRetry={() => void preflight.reload()} />
      )}
    </>
  );
  return { blocked, view };
}

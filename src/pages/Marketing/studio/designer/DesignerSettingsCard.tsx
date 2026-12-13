import { WandSparkles } from "lucide-react";
import { Switch } from "@/components/ui/standard/Field";
import { useHas } from "@/lib/access/useAccess";
import { DESIGNER_WORKER_NOTE } from "@/lib/aiPlanText";
import { featurePlanText } from "@/lib/aiUsage/client";
import { useMarketingDesignerApi as useDesignerApi, MarketingReadFeedback, useMarketingSettings } from "../../MarketingFeedback";
import { MarketingButton } from "../../StandardControls";
import { Status, useStudio } from "../../StudioWorkspace";
import { useLoad } from "../common";
import { StudioCard } from "../pieces";
import { Messages } from "./common";
import "@/components/ui/standard/tokens.css";
import "./designer.css";

/**
 * The company's own switches for the designer: whether it works at all, and whether
 * it may use paid picture edits (more sky around a picture). Both are ai.manage's;
 * the deployment's capability (config/studio-designer.json) and its worker have to
 * be on as well before anything is drawn. Outside the plan (image_design) the card says so
 * and offers no switch; the server refuses switching on and queueing as well. What it uses shows on Settings > AI use,
 * in riyals, under image design.
 */
export function DesignerSettingsCard() {
  const s = useStudio();
  const api = useDesignerApi();
  const canAi = useHas("technical", "ai.manage");
  const setup = useLoad(() => api.setup());
  // Whether the plan offers image design (AI-23 r1). Unknown while it loads or if it fails.
  const plan = useLoad(() => api.act<{ in_plan: boolean }>("designer_plan"));
  const d = setup.data;
  const notInPlan = plan.data?.in_plan === false, planAllowed = plan.data?.in_plan === true;
  type Preferences = { enabled: boolean; picture_edits_enabled: boolean };
  const initial: Preferences | null = d ? { enabled: d.enabled, picture_edits_enabled: d.picture_edits_enabled } : null;
  const empty: Preferences = { enabled: false, picture_edits_enabled: false };
  const preferences = useMarketingSettings('marketing-designer-settings', initial, empty, canAi && (planAllowed || d?.enabled === true || d?.picture_edits_enabled === true), (value) => {
    const row = value && typeof value === 'object' ? value as Record<string, unknown> : {}, base = initial ?? empty;
    return { enabled: canAi && typeof row.enabled === 'boolean' && (planAllowed || row.enabled === false) ? row.enabled : base.enabled, picture_edits_enabled: canAi && typeof row.picture_edits_enabled === 'boolean' && (planAllowed || row.picture_edits_enabled === false) ? row.picture_edits_enabled : base.picture_edits_enabled };
  }, async (patch, acknowledge) => {
    if (!canAi || (!planAllowed && Object.values(patch).some((value) => value === true))) throw new Error('permission_required');
    await api.act('designer_switch', { ...(Object.prototype.hasOwnProperty.call(patch, 'enabled') ? { is_enabled: patch.enabled } : {}), ...(Object.prototype.hasOwnProperty.call(patch, 'picture_edits_enabled') ? { picture_edits_enabled: patch.picture_edits_enabled } : {}) });
    acknowledge(Object.keys(patch) as Array<keyof Preferences>); await setup.reload();
  });
  const { busy, feedback, notice } = preferences;
  const title = s.text("المصمم", "The designer");
  return (
    <><Messages>{feedback}{notice}</Messages>
      <StudioCard level={2} roomy icon={<WandSparkles />} title={title}
        tools={notInPlan
          ? <Status tone="attention">{s.text("ليست ضمن باقتك", "Not in your plan")}</Status>
          : d && <Status tone={d.enabled ? "success" : "attention"}>{d.enabled ? s.text("مفعّل", "On") : s.text("غير مفعّل", "Off")}</Status>}>
        <MarketingReadFeedback reads={[setup, plan]} />
        <p className="dz-note">{notInPlan ? featurePlanText(false, s.ar, canAi) : s.text(DESIGNER_WORKER_NOTE.ar, DESIGNER_WORKER_NOTE.en)}</p>
        {d && !notInPlan && (
          <div className="dz-switches">
            <Switch label={s.text("التشغيل", "Switch")} description={s.text("السماح للمصمم بالعمل لهذه الشركة", "Let the designer work for this company")}
              disabled={!canAi || busy || (!planAllowed && !preferences.draft.enabled)} checked={preferences.draft.enabled} onChange={(checked) => preferences.change({ enabled: checked })} />
            <Switch label={s.text("تعديل الصور", "Picture edits")} description={s.text("إضافة سماء حول الصورة حين يقع الكلام على المبنى (تُحتسب كل صورة في استخدام الذكاء الاصطناعي)", "Add sky around a picture when the words land on the building (each picture counts in AI use)")}
              disabled={!canAi || busy || (!planAllowed && !preferences.draft.picture_edits_enabled)} checked={preferences.draft.picture_edits_enabled} onChange={(checked) => preferences.change({ picture_edits_enabled: checked })} />
          </div>
        )}
        {!canAi && d && !notInPlan && <p className="dz-note">{s.text("يغيّرها مسؤول الذكاء الاصطناعي.", "An AI manager changes these.")}</p>}
        {preferences.partiallySaved && <p role="status" className="dz-note">{s.text('حُفظ جزء من التغييرات. إعادة المحاولة تحفظ ما بقي فقط.', 'Some changes were saved. Retry saves only what is still pending.')}</p>}
        {preferences.pending && canAi && <div className="marketing-savebar"><p role="status" className="dz-note">{s.text('تغييراتك بانتظار الحفظ.', 'Your changes are waiting to be saved.')}</p><MarketingButton busy={busy} disabled={busy || !canAi} onClick={preferences.save}>{s.text('حفظ التغييرات المعلقة', 'Save pending changes')}</MarketingButton></div>}
      </StudioCard>
    </>
  );
}

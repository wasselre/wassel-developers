import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { EmptyLine } from "@/components/ui/standard/EmptyLine";
import { EmptyState } from "@/components/ui/standard/States";
import { useHas } from "@/lib/access/useAccess";
import { useDesignerLive, type DesignStep } from "@/lib/studioDesigner/client";
import { useMarketingAction as useAct, useMarketingDesignerApi as useDesignerApi, useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from "../../MarketingFeedback";
import { useStudio } from "../../StudioWorkspace";
import { DESIGNS, DesignerViewSwitch, StudioFilters, useLoad } from "../common";
import { GridListSwitch, gridListPanel, StudioSetupLine, useGridList, useStudioAccount, type SetupStep } from "../pieces";
import { DesignerHead, Messages } from "./common";
import { DesignCards } from "./DesignCards";
import { NewDesign, type NewDesignDraft } from "./NewDesign";
import { useMarketingClient } from '@/lib/marketingClients';

type Section = "work" | "approved";
const SECTION_OF: Record<DesignStep, Section> = { brief: "work", drawing: "work", review: "work", approved: "approved" };

/**
 * The designer: designs made from the writer's approved words and an approved design profile, on the project's own
 * pictures. Each is drawn, checked and fixed, then a person approves it and sends it to a content item. A new one is a
 * task of its own, at `?new=design`, so Back leaves it.
 */
export function DesignerHome() {
  const s = useStudio();
  const api = useDesignerApi();
  const writer = useWriterApi();
  const navigate = useNavigate();
  const canMake = useHas("marketing", "designer.make");
  const setup = useLoad(() => api.setup());
  const { clientId } = useMarketingClient();
  const designs = useLoad(() => api.designs(clientId), [clientId]);
  const profiles = useLoad(() => api.profiles(clientId), [clientId]);
  const cards = useLoad(() => writer.cards(clientId), [clientId]);
  useDesignerLive(["mos_designs", "mos_design_profiles"], () => { void designs.reload(); void profiles.reload(); });
  const { busy, bind, feedback, notice } = useAct();
  const account = useStudioAccount();
  const [params, setParams] = useSearchParams();
  const making = canMake && params.get("new") === "design";
  const show = (open: boolean) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (open) next.set("new", "design"); else next.delete("new");
    return next;
  }, { replace: !open });
  const [layout, setLayout] = useGridList();
  // Chips toggle as on the writer's cards; none on shows every design.
  const [on, setOn] = useState<Section[]>([]);
  // Kept here, so leaving the task and coming back finds the same choices (L4.4).
  const [draft, setDraft] = useState<NewDesignDraft>({ cardId: "", profileId: "", formats: ["4x5", "9x16"] });
  const approvedCards = useMemo(() => cards.data && cards.data.filter((c) => c.step === "approved" && c.draft), [cards.data]);
  const approvedProfiles = useMemo(() => profiles.data && profiles.data.filter((p) => p.status === "approved"), [profiles.data]);
  const list = designs.data ?? [];
  const inSection = (k: Section) => list.filter((d) => SECTION_OF[d.step] === k);
  const shown = list.filter((x) => !on.length || on.includes(SECTION_OF[x.step]));
  const d = setup.data;
  const steps: SetupStep[] = d ? [
    { done: d.brand_named, text: s.text("اسم الشركة في الهوية", "The company's name in Brand"), to: "/m/studio/brand" },
    { done: d.logo_set, text: s.text("شعار الشركة في الهوية", "The company's logo in Brand"), to: "/m/studio/brand" },
    { done: d.colors > 0, text: s.text("ألوان الشركة في الهوية", "The company's colours in Brand"), to: "/m/studio/brand" },
    { done: d.approved_profiles > 0, text: s.text("ملف تصميم معتمد", "An approved design profile"), to: "/m/studio/designer/profiles" },
    { done: d.approved_words > 0, text: s.text("كلمات معتمدة من الكاتب", "Words approved in the writer"), to: "/m/studio" },
    { done: d.enabled, text: s.text("تشغيل المصمم (مسؤول الذكاء الاصطناعي)", "The designer switched on (an AI manager)") },
  ] : [];
  const profileLabel = (id: string) => {
    const p = (profiles.data ?? []).find((x) => x.id === id);
    return p ? `${p.profile_no} · ${s.ar ? p.name_ar : p.name_en}` : "—";
  };
  const { cardId, profileId, formats } = draft;
  const blocked = Boolean(busy || !cardId || !profileId);
  const create = bind("studio/designer/DesignerHome.tsx:7142", async () => {
    const r = await api.act<{ id: string }>("design_create", { card_id: cardId, profile_id: profileId, formats });
    // Back from the design returns to the designs, not to the finished task.
    navigate(`/m/studio/designer/designs/${r.id}`, { replace: true });
  }, undefined, blocked);

  if (making) {
    return (
      <NewDesign draft={draft} onChange={setDraft} cards={approvedCards} profiles={approvedProfiles} account={account} busy={Boolean(busy)} onCreate={create} onClose={() => show(false)}>
        <Messages>{feedback}{notice}</Messages>
        <MarketingReadFeedback reads={[profiles, cards]} />
      </NewDesign>
    );
  }
  const label = s.text("التصاميم", "Designs");
  return (
    <><Messages>{feedback}{notice}</Messages>
      <DesignerHead title={s.text("المصمم", "The designer")}
        views={<DesignerViewSwitch />}
        help={s.text("يرسم التصميم من كلمات معتمدة وملف تصميم معتمد وصور المشروع نفسه، ثم يفحصه ويصلح ما يحتاج، ولا يُنشر شيء قبل موافقة شخص.", "It draws a design from approved words, an approved design profile and the project's own pictures, then checks it and fixes what needs it. Nothing goes out before a person approves it.")}
        primary={canMake ? { label: s.text("تصميم جديد", "New design"), onClick: () => show(true) } : undefined} />
      <div className="dz-page">
        <MarketingReadFeedback reads={[setup, designs, profiles, cards]} />
        <StudioSetupLine label={s.text("قبل أول تصميم", "Before the first design")} steps={steps} />
        {/* No status row over an empty list, as on the cards. */}
        {list.length > 0 && (
          <div className="dz-bar">
            <StudioFilters label={s.text("حالة التصاميم", "The designs' status")} on={on} onChange={setOn} noun={DESIGNS}
              filters={(["work", "approved"] as Section[]).map((k) => ({ key: k, label: k === "work" ? s.text("قيد العمل", "In progress") : s.text("معتمدة", "Approved"), count: inSection(k).length }))}
              shown={shown.length} total={list.length} />
            <GridListSwitch id="designs" value={layout} onChange={setLayout} label={s.text("عرض التصاميم", "How the designs show")} />
          </div>
        )}
        {designs.data && !list.length && <EmptyState message={canMake ? s.text("تظهر تصاميمك هنا. اختر كلمات معتمدة وملف تصميم معتمدًا لتبدأ.", "Your designs show here. Choose approved words and an approved design profile to start.") : s.text("تظهر تصاميم الشركة هنا.", "The company's designs show here.")} />}
        {list.length > 0 && (
          <div {...gridListPanel("designs", layout)}>
            {shown.length
              ? <DesignCards key={on.join()} layout={layout} label={label} designs={shown} cards={cards.data ?? []} account={account} profileLabel={profileLabel} />
              : <EmptyLine message={s.text("لا تصاميم هنا", "No designs here")} />}
          </div>
        )}
      </div>
    </>
  );
}

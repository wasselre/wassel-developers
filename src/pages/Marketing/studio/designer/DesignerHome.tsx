import { useMarketingAction as useAct } from '../../MarketingFeedback';
import { useMarketingDesignerApi as useDesignerApi, useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../../MarketingFeedback';
import { MarketingButton } from '../../StandardControls';
import { MarketingPageTitle } from '../../StandardControls';
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Check, Circle } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useDesignerLive, type DesignStep } from "@/lib/studioDesigner/client";
import {  } from "@/lib/studioWriter/client";
import type { FormatKey } from "@/lib/studioDesigner/core";
import { Status, StudioEmpty, dateText, useStudio } from "../../StudioWorkspace";
import { Field } from "../../StudioForms";
import { ChoiceButtons } from "@/components/ui/standard/ChoiceButtons";
import { DESIGNS, DesignerViews, StudioFilters, useLoad } from "../common";
import { DESIGN_STEP, FORMAT_LABEL } from "./common";

type Section = "work" | "approved";
const SIZES: FormatKey[] = ["4x5", "9x16", "16x19"];
const SECTION_OF: Record<DesignStep, Section> = { brief: "work", drawing: "work", review: "work", approved: "approved" };

/**
 * The designer: designs made from the writer's approved words and an approved
 * design profile, on the project's own pictures. Each is drawn, checked and fixed,
 * then a person approves it and sends it to a content item.
 */
export function DesignerHome() {
  const s = useStudio();
  const api = useDesignerApi();
  const writer = useWriterApi();
  const navigate = useNavigate();
  const canMake = useHas("marketing", "designer.make");
  const setup = useLoad(() => api.setup());
  const designs = useLoad(() => api.designs());
  const profiles = useLoad(() => api.profiles());
  const cards = useLoad(() => writer.cards());
  useDesignerLive(["mos_designs", "mos_design_profiles"], () => { void designs.reload(); void profiles.reload(); });
  const { busy, bind, feedback, notice } = useAct();
  // Chips toggle as on the writer's cards; none on shows every design.
  const [on, setOn] = useState<Section[]>([]);
  const [cardId, setCardId] = useState("");
  const [profileId, setProfileId] = useState("");
  const [formats, setFormats] = useState<FormatKey[]>(["4x5", "9x16"]);
  // Unchoosing the last size keeps it and says why (W7).
  const [lastSizeKept, setLastSizeKept] = useState(false);
  const approvedCards = useMemo(() => (cards.data ?? []).filter((c) => c.step === "approved" && c.draft), [cards.data]);
  const approvedProfiles = useMemo(() => (profiles.data ?? []).filter((p) => p.status === "approved"), [profiles.data]);
  const list = designs.data ?? [];
  const inSection = (k: Section) => list.filter((d) => SECTION_OF[d.step] === k);
  const shown = list.filter((x) => !on.length || on.includes(SECTION_OF[x.step]));
  const d = setup.data;
  const checks: [boolean, string, string | null][] = d ? [
    [d.brand_named, s.text("اسم الشركة في الهوية", "The company's name in Brand"), "/m/studio/brand"],
    [d.logo_set, s.text("شعار الشركة في الهوية", "The company's logo in Brand"), "/m/studio/brand"],
    [d.colors > 0, s.text("ألوان الشركة في الهوية", "The company's colours in Brand"), "/m/studio/brand"],
    [d.approved_profiles > 0, s.text("ملف تصميم معتمد", "An approved design profile"), "/m/studio/designer/profiles"],
    [d.approved_words > 0, s.text("كلمات معتمدة من الكاتب", "Words approved in the writer"), "/m/studio"],
    [d.enabled, s.text("تشغيل المصمم (مسؤول الذكاء الاصطناعي)", "The designer switched on (an AI manager)"), null],
  ] : [];
  const cardLabel = (id: string | null) => {
    const c = (cards.data ?? []).find((x) => x.id === id);
    return c?.draft?.headline || s.text("كلمات محذوفة", "Words removed");
  };
  const profileLabel = (id: string) => {
    const p = (profiles.data ?? []).find((x) => x.id === id);
    return p ? `${p.profile_no} · ${s.ar ? p.name_ar : p.name_en}` : "—";
  };
  return (
    <>{feedback}{notice}
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("المصمم", "The designer")}</MarketingPageTitle>
          <p>{s.text("يرسم التصميم من كلمات معتمدة وملف تصميم معتمد وصور المشروع نفسه، ثم يفحصه ويصلح ما يحتاج، ولا يُنشر شيء قبل موافقة شخص.", "It draws a design from approved words, an approved design profile and the project's own pictures, then checks it and fixes what needs it. Nothing goes out before a person approves it.")}</p>
        </div>
      </div>
      <DesignerViews />
      <MarketingReadFeedback reads={[setup, designs, profiles, cards]} />
      {d && checks.some(([done]) => !done) && (
        <section className="app-card">
          <h3 className="app-panel-title">{s.text("قبل أول تصميم", "Before the first design")}</h3>
          <ul className="dz-checklist">
            {checks.map(([done, label, to]) => (
              <li key={label} className={done ? "done" : ""}>
                {done ? <Check size={15} /> : <Circle size={15} />}
                {to && !done ? <Link to={to}>{label}</Link> : <span>{label}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {canMake && (
        <section className="app-card">
          <h3 className="app-panel-title">{s.text("تصميم جديد", "A new design")}</h3>
          <div className="app-fields">
            <Field full label={s.text("الكلمات المعتمدة", "The approved words")}>
              <select value={cardId} onChange={(e) => setCardId(e.target.value)}>
                <option value="">{approvedCards.length ? s.text("اختر كلمات معتمدة", "Choose approved words") : s.text("لا كلمات معتمدة بعد", "No approved words yet")}</option>
                {approvedCards.map((c) => <option key={c.id} value={c.id}>{s.projectName(c.project_id)} · {c.draft?.headline}</option>)}
              </select>
            </Field>
            <Field full label={s.text("ملف التصميم", "The design profile")}>
              <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                <option value="">{approvedProfiles.length ? s.text("اختر ملفًا معتمدًا", "Choose an approved profile") : s.text("لا ملفات معتمدة بعد", "No approved profiles yet")}</option>
                {approvedProfiles.map((p) => <option key={p.id} value={p.id}>{p.profile_no} · {s.ar ? p.name_ar : p.name_en}</option>)}
              </select>
            </Field>
            <Field full label={s.text("المقاسات", "The sizes")}>
              {/* The standard choice buttons: a chosen size is sand with an earth ring, never earth (B1.3, P1.2).
                  At least one size stays chosen. */}
              <ChoiceButtons multiple label={s.text("المقاسات", "The sizes")} value={formats}
                options={SIZES.map((f) => ({ value: f, label: s.ar ? FORMAT_LABEL[f]!.ar : FORMAT_LABEL[f]!.en }))}
                onChange={(next) => { setLastSizeKept(!next.length); if (next.length) setFormats(SIZES.filter((f) => next.includes(f))); }} />
              {lastSizeKept && <small role="status">{s.text("اختر مقاسًا واحدًا على الأقل.", "Choose at least one size.")}</small>}
            </Field>
          </div>
          <MarketingButton className="app-btn primary" disabled={busy || !cardId || !profileId}
            onClick={bind("studio/designer/DesignerHome.tsx:7142", async () => {
              const r = await api.act<{ id: string }>("design_create", { card_id: cardId, profile_id: profileId, formats });
              navigate(`/m/studio/designer/designs/${r.id}`);
            }, undefined, Boolean(busy || !cardId || !profileId))} busy={Boolean(busy)}>
            {s.text("أنشئ التصميم", "Create the design")}
          </MarketingButton>
        </section>
      )}
      {/* No status row over an empty list, as on the cards. */}
      {list.length > 0 && (
        <StudioFilters label={s.text("حالة التصاميم", "The designs' status")} on={on} onChange={setOn} noun={DESIGNS}
          filters={(["work", "approved"] as Section[]).map((k) => ({ key: k, label: k === "work" ? s.text("قيد العمل", "In progress") : s.text("معتمدة", "Approved"), count: inSection(k).length }))}
          shown={shown.length} total={list.length} />
      )}
      {designs.data && !shown.length && <StudioEmpty title={s.text("لا تصاميم هنا", "No designs here")} description={s.text("اختر كلمات معتمدة وملف تصميم معتمدًا لتبدأ.", "Choose approved words and an approved design profile to start.")} />}
      <div className="app-grid cards">
        {shown.map((x) => (
          <Link key={x.id} className="app-card clickable" to={`/m/studio/designer/designs/${x.id}`}>
            <div className="app-card-top">
              <span className="app-ref">{s.projectName(x.project_id)}</span>
              <Status tone={DESIGN_STEP[x.step].tone}>{s.ar ? DESIGN_STEP[x.step].ar : DESIGN_STEP[x.step].en}</Status>
            </div>
            <strong className="app-card-title">{x.words?.headline ?? cardLabel(x.card_id)}</strong>
            <p className="app-muted">{profileLabel(x.profile_id)} · v{x.profile_version}</p>
            {x.attention && <p className="dz-attention">{x.attention}</p>}
            <div className="app-card-footer">
              <span>{x.formats.map((f) => (s.ar ? FORMAT_LABEL[f]?.ar : FORMAT_LABEL[f]?.en)).join(" · ")}</span>
              <span>{dateText(x.updated_at, s.ar, true)}</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
